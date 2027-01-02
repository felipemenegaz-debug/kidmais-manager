import { registrarFalhaDeServico } from "@/lib/http/erros-do-servidor";
import { after, NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { camposComerciaisFechamento, mensagemPeriodoDoPedido, pacoteDaTelaPublicaSchema, periodoDoPedido, temPeriodoDoPedido } from "@/lib/fechamentos/comercial-schema";
import { FORMA_PAGAMENTO_BANCO, traduzirAdicionais } from "@/lib/fechamentos/comercial-input";
import { CondicaoPagamentoError } from "@/lib/comercial/condicao-pagamento";
import {
  isAvailabilityServiceError,
  revalidarHorarioSelecionado,
} from "@/lib/disponibilidade/services";
import { escopoDaEmpresa } from "@/lib/disponibilidade/escopo";
import { codigoEmpresaDoPedido, escopoCotacaoPublica, type EscopoCotacaoPublica } from "@/lib/comercial/cotacao-publica";
import { db, withTransaction } from "@/lib/db/postgres";
import { registrarLeadPublico } from "@/lib/marketing/meta/lead-publico";
import { FORMATO_FBC } from "@/lib/marketing/meta/clique";
import { hashesDoContato } from "@/lib/marketing/meta/payload";
import { configuracaoSite } from "@/lib/site/configuracao";
import { PacoteAdminError } from "@/lib/comercial/pacotes-admin";
import { buscarPacoteVigenteDaEmpresaPorCodigo } from "@/lib/comercial/repositories";
import { apiErrorResponse } from "@/lib/http/api-response";
import { limitarPublico } from "@/lib/http/limite-publico";
import { isPricingServiceError } from "@/lib/comercial/services";
import {
  criarFechamentoPublicoComIdentidade,
  isFechamentoServiceError,
  salaoIndisponivelE2b,
} from "@/lib/fechamentos/services";
import { combinadosPublicos } from "@/lib/agenda/combinados-publicos";
import { decidirPreferencia } from "@/lib/agenda/preferencia-salao";
import { isIdentityServiceError } from "@/lib/identidade/services";
import { isClienteServiceError } from "@/lib/clientes/services";
import { codigoDoPacoteDoEndereco } from "@/lib/comercial/pacotes-v1";
import { travarConfiguracaoAgenda } from "@/lib/agenda/trava-configuracao";
import { registrar } from "@/lib/log/registro";
import { rota } from "@/lib/log/rota";
import { temNascimento } from "@/lib/clientes/data-nascimento";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const fechamentoSchema = z.object({
  identidadeTipo: z.enum(["NOVO_CLIENTE", "CLIENTE_EXISTENTE"]),
  provaIdentidade: z.string().trim().min(32).max(512).nullable().optional(),
  consentimentoMeta: z.number().int().positive().max(2147483647).optional(),
  fbc: z.string().regex(FORMATO_FBC).optional().catch(undefined),
  solicitarAtualizacaoCadastro: z.boolean().default(false),
  aniversarianteIdExistente: z.string().uuid().nullable().optional(),

  ...camposComerciaisFechamento,
  valorCombinado: z.unknown().optional(),
  totalExibidoCentavos: z.number().int().safe().nonnegative().optional(),
  pacote: pacoteDaTelaPublicaSchema,
  escolhasBuffet: z.record(z.string().max(80), z.array(z.uuid()).max(30)).optional(),
  // S-D: salão de preferência escolhido em "Conheça os salões" (o serviço confere de novo sob a trava da data).
  salaoPreferido: z.string().uuid().nullable().optional(),

  nomeCliente: z.string().trim().min(3),
  // PF: CPF obrigatório. PJ já cadastrada (Entrega B): CNPJ no lugar do CPF; o serviço confere o tipo no cadastro.
  cpf: z.string().max(20).default(""),
  cnpj: z.string().trim().max(20).optional(),
  // PJ nova: opcionais, validados no serviço como no CRM.
  nomeFantasia: z.string().trim().max(180).optional(),
  representanteNome: z.string().trim().max(180).optional(),
  representanteCpf: z.string().trim().max(20).optional(),
  rg: z.string().trim().max(30).optional(),
  email: z.string().trim().email(),
  telefone: z.string().optional(),
  whatsapp: z.string().optional(),

  cep: z.string().min(8),
  logradouro: z.string().trim().min(2),
  numero: z.string().trim().min(1),
  complemento: z.string().optional(),
  bairro: z.string().trim().min(2),
  cidade: z.string().trim().min(2),
  uf: z.string().trim().length(2),

  outroResponsavel: z.string().trim().max(180).optional(),
  nomeAniversariante: z.string().trim().min(1),
  idadeAniversariante: z.union([z.number().int().min(0).max(120), z.literal("")]),
  dataNascimentoAniversariante: z.string().date().nullable().optional(),
  temaFesta: z.string().trim().max(200).optional(),


}).refine(temPeriodoDoPedido, mensagemPeriodoDoPedido)
  .refine((d) => Boolean(d.cnpj) || d.cpf.length >= 11, { path: ["cpf"], message: "Informe o CPF." });

function requestMetadata(request: NextRequest) {
  const forwarded = request.headers.get("x-forwarded-for");
  const ip = forwarded?.split(",")[0]?.trim() || null;
  return {
    requestId: request.headers.get("x-request-id"),
    ip,
    userAgent: request.headers.get("user-agent"),
  };
}

/**
 * E2b (plano rev. 2.1, R2-P2-2): a revalidação do horário falhou e o pedido traz salão de preferência. Com
 * combinadosPublicos, diagnostica a preferência numa transação SÓ DE LEITURA, com as mesmas travas (configuração
 * compartilhada → data), sem gravar nada:
 *   * recusa genérica → 409 SALAO_INDISPONIVEL sem `detalhes.motivo`;
 *   * recusa com motivo → 409 SALAO_INDISPONIVEL com `detalhes.motivo`;
 *   * ACEITA (o salão serviria; a falha é de outra natureza) → null: vale o erro original da revalidação.
 * Desligado, sem configuração (pedido legado por turno) ou sem o pacote: null (a resposta da E2a).
 */
async function recusaDaPreferencia(d: z.infer<typeof fechamentoSchema>, escopo: EscopoCotacaoPublica, codigoPacote: string) {
  if (!d.salaoPreferido || !d.configuracaoId || !(await combinadosPublicos(db()))) return null;
  // Falha do banco aqui sobe até o .catch de quem chama, que a registra e devolve null (vale o erro original).
  const pacote = await buscarPacoteVigenteDaEmpresaPorCodigo(escopo.empresaId, codigoPacote, db());
  if (!pacote) return null;
  const decisao = await withTransaction(async (tx) => {
    await tx.query("SET TRANSACTION READ ONLY");
    await travarConfiguracaoAgenda(tx, escopo.empresaId, { modo: "COMPARTILHADA", linha: "SO_LEITURA" });
    return decidirPreferencia(tx, {
      data: d.dataFesta, inicio: d.horarioInicio, fim: d.horarioFim, configuracaoId: d.configuracaoId!, pacoteId: pacote.id,
      empresaId: escopo.empresaId, estabelecimentoId: escopo.estabelecimentoId ?? null, convidados: d.convidadosPagantes,
    }, d.salaoPreferido!);
  });
  if (decisao.resultado === "ACEITA") return null;
  const erro = salaoIndisponivelE2b(decisao.resultado === "RECUSA_COM_MOTIVO" ? decisao.motivo : undefined);
  return NextResponse.json({ ok: false, erro: erro.message, codigo: erro.code, detalhes: erro.details }, { status: erro.httpStatus });
}

export const POST = rota("/api/fechamentos", async function POST(request: NextRequest) {
  const limite = await limitarPublico(request, "PEDIDO");
  if (limite) return limite;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, erro: "Corpo JSON inválido.", codigo: "JSON_INVALIDO" },
      { status: 400 },
    );
  }

  // Com a data de nascimento, a idade é recalculada no serviço: a digitada não conta nem recusa o pedido.
  if (body && typeof body === "object" && temNascimento((body as Record<string, unknown>).dataNascimentoAniversariante)) {
    body = { ...body, idadeAniversariante: "" };
  }
  const dados = fechamentoSchema.safeParse(body);
  if (!dados.success) {
    return NextResponse.json(
      { ok: false, erro: "Dados inválidos.", detalhes: dados.error.flatten() },
      { status: 400 },
    );
  }

  // Pacote antes de qualquer operação, pelo endereço (sem banco): endereço atual (dona da agenda pública) = os sete
  // ids V1 e os extras dela P_… (F2; fora deles: 400 "Dados inválidos."); /b/<código> = id V1 ou código (POCKET, P_…).
  let enderecoDaEmpresa: boolean;
  try {
    enderecoDaEmpresa = codigoEmpresaDoPedido(request.nextUrl) !== null;
  } catch (error) {
    // Mesmo formato da recusa do escopo abaixo (código de empresa inválido = 404 do escopo).
    if (isAvailabilityServiceError(error)) {
      registrarFalhaDeServico("[Kidmais Fechamentos API]", error, error.httpStatus);
      return NextResponse.json({ ok: false, erro: error.message, codigo: error.code }, { status: error.httpStatus });
    }
    return apiErrorResponse(error);
  }
  const codigoPacote = codigoDoPacoteDoEndereco(dados.data.pacote, enderecoDaEmpresa);
  if (!codigoPacote) {
    return enderecoDaEmpresa
      ? NextResponse.json(
        {
          ok: false,
          erro: "O pacote selecionado ainda não está disponível para fechamento online.",
          codigo: "PACOTE_FORA_ESCOPO_V1",
        },
        { status: 409 },
      )
      : NextResponse.json({ ok: false, erro: "Dados inválidos." }, { status: 400 });
  }

  if (
    dados.data.identidadeTipo === "CLIENTE_EXISTENTE" &&
    !dados.data.provaIdentidade
  ) {
    return NextResponse.json(
      {
        ok: false,
        erro: "Confirme sua identidade antes de concluir o Fechamento.",
        codigo: "IDENTIDADE_OBRIGATORIA",
      },
      { status: 401 },
    );
  }

  let horarioRevalidado: Awaited<ReturnType<typeof revalidarHorarioSelecionado>>;
  let escopo: EscopoCotacaoPublica;
  // E2b: o escopo já resolvido (com a unidade) quando a revalidação falha; null se a falha foi antes dele.
  let escopoResolvido: EscopoCotacaoPublica | null = null;
  try {
    // Cliente existente: a prova de identidade é emitida só para cliente desta empresa (escopo em /api/identidade)
    // e o serviço confere de novo que o cliente comprovado é da empresa do pacote.
    escopo = await escopoCotacaoPublica(db, codigoEmpresaDoPedido(request.nextUrl), { escrita: true });
    const unidade = await escopoDaEmpresa(db(), escopo.empresaId, escopo.estabelecimentoId, { exigirUnidade: true });
    escopo.estabelecimentoId = unidade.estabelecimentoId;
    escopoResolvido = escopo;
    horarioRevalidado = await revalidarHorarioSelecionado({
      data: dados.data.dataFesta,
      ...periodoDoPedido(dados.data),
      pacoteCodigo: codigoPacote,
      inicio: dados.data.horarioInicio,
      fim: dados.data.horarioFim,
      ajusteMinutos: Number(dados.data.ajusteHorario),
      // S-C: com capacidade por salão, recusa (409 SEM_SALAO_PARA_CONVIDADOS) antes de gravar qualquer coisa.
      convidados: dados.data.convidadosPagantes,
      // E2b: o combinado conta só com combinadosPublicos (desligado = E2a).
      ...((await combinadosPublicos(db())) ? { incluirCombinados: true } : {}),
    }, undefined, { empresaId: escopo.empresaId, estabelecimentoId: escopo.estabelecimentoId });
  } catch (error) {
    if (isAvailabilityServiceError(error)) {
      // Antes do diagnóstico: a falha de servidor original fica no log mesmo quando a resposta é a recusa do salão.
      registrarFalhaDeServico("[Kidmais Fechamentos API]", error, error.httpStatus);
      // E2b (R2-P2-2): com salão de preferência, a recusa do salão sai antes do erro de disponibilidade.
      // Falha da leitura do diagnóstico: vale o erro original (nada foi gravado).
      const preferencia = escopoResolvido
        ? await recusaDaPreferencia(dados.data, escopoResolvido, codigoPacote).catch((erro) => {
          registrar("[Kidmais Fechamentos API]", "diagnóstico da preferência falhou", { erro }, "erro");
          return null;
        })
        : null;
      if (preferencia) return preferencia;
      return NextResponse.json(
        { ok: false, erro: error.message, codigo: error.code },
        { status: error.httpStatus },
      );
    }
    return apiErrorResponse(error);
  }

  const adicionais = traduzirAdicionais(dados.data.adicionaisSelecionados, dados.data.adicionaisQuantidades, dados.data.adicionaisEscolhas);
  if (!adicionais.ok) {
    return NextResponse.json(
      { ok: false, erro: adicionais.erro, codigo: adicionais.codigo },
      { status: 409 },
    );
  }

  let pacote;
  try {
    pacote = await buscarPacoteVigenteDaEmpresaPorCodigo(escopo.empresaId, codigoPacote, db());
  } catch (error) {
    if (error instanceof PacoteAdminError) {
      registrarFalhaDeServico("[Kidmais Fechamentos API]", error, error.httpStatus);
      return NextResponse.json(
        { ok: false, erro: error.message, codigo: error.code },
        { status: error.httpStatus, headers: { "Cache-Control": "no-store" } },
      );
    }
    throw error;
  }
  if (!pacote) {
    return NextResponse.json(
      {
        ok: false,
        erro: "O pacote selecionado não está disponível para contratação.",
        codigo: "PACOTE_NAO_ENCONTRADO",
      },
      { status: 404 },
    );
  }

  try {
    const identidade =
      dados.data.identidadeTipo === "CLIENTE_EXISTENTE"
        ? ({
            tipo: "CLIENTE_EXISTENTE" as const,
            provaToken: dados.data.provaIdentidade!,
            atualizarCadastro: dados.data.solicitarAtualizacaoCadastro,
          })
        : ({ tipo: "NOVO_CLIENTE" as const });

    const resultado = await criarFechamentoPublicoComIdentidade({
      dataEvento: dados.data.dataFesta,
      horarioInicio: horarioRevalidado.candidato.inicio,
      horarioFim: horarioRevalidado.candidato.fim,
      configuracaoAgendaId: horarioRevalidado.periodo.configuracaoId,
      pacoteId: pacote.id,
      empresaEsperada: escopo.empresaId,
      estabelecimentoId: escopo.estabelecimentoId,
      convidados: dados.data.convidadosPagantes,
      adicionais: adicionais.itens,
      totalExibidoCentavos: dados.data.totalExibidoCentavos,
      buffetStatus: dados.data.buffetDefinicao === "agora" ? "DEFINIDO" : "PENDENTE",
      escolhasBuffet: dados.data.escolhasBuffet,
      salaoPreferido: dados.data.salaoPreferido ?? null,
      buffetSalgados: dados.data.buffetSalgados,
      buffetBebidas: dados.data.buffetBebidas,
      buffetDoces: dados.data.buffetDoces,
      buffetBolo: dados.data.buffetBolo,
      buffetOutros: dados.data.buffetOutros,
      buffetLembrancinha: dados.data.buffetLembrancinha,
      buffetEmpratado: dados.data.buffetEmpratado,
      buffetBombom: dados.data.buffetBombom,
      alteracoesPacote: dados.data.alteracoesPacote,
      observacoesCliente: dados.data.observacoesCliente,
      idadeAniversarianteEvento:
        dados.data.idadeAniversariante === "" ? null : dados.data.idadeAniversariante,
      temaFesta: dados.data.temaFesta,
      formaPagamentoPretendida: FORMA_PAGAMENTO_BANCO[dados.data.formaPagamento],
      condicaoPixPretendida: dados.data.condicaoPixPretendida,
      descontoFormaPagamentoExibido: dados.data.descontoFormaPagamentoExibido,
      somaDescontoDiaExibida: dados.data.somaDescontoDiaExibida,
      valorFinalExibidoCentavos: dados.data.valorFinalExibidoCentavos,
      responsavelAdicionalNome: dados.data.outroResponsavel,
      identidade,
      cliente: {
        nomeCompleto: dados.data.nomeCliente,
        cpf: dados.data.cpf,
        cnpj: dados.data.cnpj || null,
        nomeFantasia: dados.data.nomeFantasia || null,
        representanteNome: dados.data.representanteNome || null,
        representanteCpf: dados.data.representanteCpf || null,
        rg: dados.data.rg,
        telefone: dados.data.telefone,
        whatsapp: dados.data.whatsapp,
        email: dados.data.email,
        cep: dados.data.cep,
        logradouro: dados.data.logradouro,
        numero: dados.data.numero,
        complemento: dados.data.complemento,
        bairro: dados.data.bairro,
        cidade: dados.data.cidade,
        uf: dados.data.uf,
      },
      aniversariante: {
        aniversarianteIdExistente: dados.data.aniversarianteIdExistente,
        nome: dados.data.nomeAniversariante,
        temaPadrao: dados.data.temaFesta,
        dataNascimento: dados.data.dataNascimentoAniversariante ?? null,
      },
      ...requestMetadata(request),
      cpfSemRevelarCadastro: escopo.porCodigo,
    });

    const fechamento = resultado.fechamento;
    const resumo = resultado.resumoComercial;
    const consentimentoMeta = dados.data.consentimentoMeta;
    if (consentimentoMeta !== undefined) {
      const empresaId = escopo.empresaId;
      const origem = configuracaoSite().origem;
      const hashesContato = hashesDoContato({
        clienteId: fechamento.clienteId,
        email: dados.data.email,
        telefone: dados.data.telefone,
        whatsapp: dados.data.whatsapp,
      });
      const fbc = dados.data.fbc;
      after(() => registrarLeadPublico(withTransaction, empresaId, fechamento.id, consentimentoMeta, hashesContato, origem, fbc));
    }

    return NextResponse.json(
      {
        ok: true,
        fechamentoId: fechamento.id,
        protocolo: `KM-${fechamento.id.slice(0, 8).toUpperCase()}`,
        status: fechamento.status,
        negociacaoNecessaria: resultado.negociacaoNecessaria,
        persistido: true,
        // Endereço por empresa: nada sobre o cadastro (CPF gravado ou não) sai na resposta pública.
        crm: escopo.porCodigo ? undefined : {
          clienteNovo: resultado.cliente.novo,
          cadastroAtualizado: resultado.cliente.cadastroAtualizado,
          cadastroCompletoParaContrato: resultado.cliente.cadastroCompletoParaContrato,
          camposFaltantesParaContrato: resultado.cliente.camposFaltantesParaContrato,
          aniversarianteNovo: resultado.aniversariante.novo,
        },
        comercial: {
          pacote: {
            id: resumo.pacote.pacote.id,
            codigo: resumo.pacote.pacote.codigo,
            nome: resumo.pacote.pacote.nome,
          },
          tabelaPreco: {
            id: resumo.pacote.tabelaPreco.id,
            codigo: resumo.pacote.tabelaPreco.codigo,
            nome: resumo.pacote.tabelaPreco.nome,
          },
          categoriaHorario: resumo.pacote.categoriaHorario,
          categoriaPrecoAplicada: fechamento.categoriaPrecoAplicada,
          configuracaoAgendaId: fechamento.configuracaoAgendaId,
          convidadosInformados: resumo.pacote.convidadosInformados,
          convidadosFaturados: resumo.pacote.convidadosFaturados,
          minimoFaturavelAplicado: resumo.pacote.minimoFaturavelAplicado,
          valorTabelaPacoteBase: resumo.valorTabelaPacoteBase,
          descontoPacote: resumo.pacote.desconto,
          valorTabelaPacoteAplicado: resumo.valorTabelaPacoteAplicado,
          adicionais: resumo.adicionais.itens,
          valorAdicionais: resumo.valorAdicionais,
          valorTotalTabela: fechamento.valorTabela,
          valorProposto: resumo.valorTotalTabela,
          valorNegociado: fechamento.valorNegociado,
          condicaoPagamento: fechamento.condicaoPagamento,
        },
      },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof CondicaoPagamentoError) {
      return NextResponse.json({ ok: false, erro: error.message, codigo: "DADOS_INVALIDOS" }, { status: 400 });
    }
    if (
      isPricingServiceError(error) ||
      isFechamentoServiceError(error) ||
      isIdentityServiceError(error) ||
      isClienteServiceError(error)
    ) {
      registrarFalhaDeServico("[Kidmais Fechamentos API]", error, error.httpStatus);
      return NextResponse.json(
        {
          ok: false,
          erro: error.message,
          codigo: error.code,
          detalhes: error.details,
        },
        { status: error.httpStatus },
      );
    }

    registrar("[Kidmais Fechamentos API]", "erro não tratado", { erro: error }, "erro");
    return NextResponse.json(
      { ok: false, erro: "Não foi possível concluir o Fechamento agora.", codigo: "ERRO_FECHAMENTO" },
      { status: 500 },
    );
  }
});
