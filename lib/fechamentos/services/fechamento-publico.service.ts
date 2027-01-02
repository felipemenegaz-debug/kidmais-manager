import type { DbExecutor } from "../../db/contracts";
import { isUniqueViolation } from "../../db/errors";
import { withTransaction } from "../../db/postgres";
import {
  atualizarAniversariante,
  atualizarCliente,
  bloquearNomeAniversariante,
  buscarAniversarianteAtivoPorNome,
  buscarAniversariantePorId,
  buscarClienteCanonicoPorCnpj,
  buscarClienteCanonicoPorCpf,
  buscarClienteCanonicoPorId,
  buscarResponsavelAtivoPorNome,
  cpfBloqueadoPorOutraEmpresa,
  INDICES_CPF_CANONICO,
  INDICE_CNPJ_CANONICO,
  criarAniversariante,
  criarCliente,
  criarResponsavel,
  registrarAuditoria,
  registrarEventoHistorico,
  registrarPossivelDuplicidade,
  type AniversarianteRecord,
  type ClienteRecord,
} from "../../clientes/repositories";
import {
  normalizarCpf,
  normalizarTelefone,
} from "../../clientes/repositories/normalizers";
import {
  analisarCadastroCliente,
  camposFaltantesParaContrato,
  pessoaJuridicaDisponivel,
  validarCadastroBasicoCliente,
} from "../../clientes/services";
import { erroNascimento, idadeDaFesta } from "../../clientes/data-nascimento";
import { diaBrasiliaIso } from "../../contratos/documento/datas-brasilia";
import { normalizarCnpj } from "../../cadastro/cnpj";
import { exigirModeloCompativelNoFechamento } from "./modelo-pj";
import { criarIdentityServiceComAmbiente } from "../../identidade/services";
import { buscarPacoteAtivoPorId } from "../../comercial/repositories";
import { criarFechamentoComercial } from "./fechamento.service";
import { resolverEscolhasBuffet, gravarEscolhasBuffet } from "./escolhas-buffet.service";
import { FechamentoServiceError } from "./errors";
import { adquirirLockConfirmacaoAgenda } from "../../disponibilidade/repositories/disponibilidade.repository";
import { preferidoInstalado, salaoServeNoDestino } from "../../agenda/salao-festa";
import { saloesProntosPublicos, SalaoPublicoIndisponivel } from "../../agenda/salao-publico";
import { combinadosPublicos } from "../../agenda/combinados-publicos";
import { decidirPreferencia } from "../../agenda/preferencia-salao";
import { TEXTO_MOTIVO_PREFERENCIA, type MotivoPreferencia } from "../../agenda/preferencia-salao-textos";
import type {
  CriarFechamentoComercialInput,
  CriarFechamentoComercialResult,
} from "./models";
import { travarConfiguracaoAgenda } from "../../agenda/trava-configuracao";

export type DadosClienteFechamentoPublico = {
  /** PJ: razão social. */
  nomeCompleto: string;
  /** PF: obrigatório. PJ: vazio (o CPF do representante não é a identidade do contratante). */
  cpf: string;
  /** Entrega B (112): contratante PJ. Cadastro existente comprovado pelo CNPJ, ou empresa nova. */
  cnpj?: string | null;
  /** Só na PJ nova (opcionais, como no CRM); na PJ existente o cadastro não muda por aqui. */
  nomeFantasia?: string | null;
  representanteNome?: string | null;
  representanteCpf?: string | null;
  rg?: string | null;
  telefone?: string | null;
  whatsapp?: string | null;
  email: string;
  cep: string;
  logradouro: string;
  numero: string;
  complemento?: string | null;
  bairro: string;
  cidade: string;
  uf: string;
};

export type AniversarianteFechamentoPublico = {
  aniversarianteIdExistente?: string | null;
  nome: string;
  temaPadrao?: string | null;
  /** Opcional. Só entra em cadastro novo ou ainda sem data: a que já existe nunca é trocada pela contratação. */
  dataNascimento?: string | null;
  /** Idade digitada: vale só quando não há data de nascimento para calcular. */
  idadeInformada?: number | null;
};

export type IdentidadeFechamentoPublico =
  | {
      tipo: "NOVO_CLIENTE";
      provaToken?: null;
      atualizarCadastro?: false;
    }
  | {
      tipo: "CLIENTE_EXISTENTE";
      provaToken: string;
      atualizarCadastro: boolean;
    };

export type CriarFechamentoPublicoInput = Omit<
  CriarFechamentoComercialInput,
  | "origemFechamento"
  | "clienteId"
  | "aniversarianteId"
  | "iniciadoPorUsuarioId"
  | "usuarioResponsavelId"
> & {
  escolhasBuffet?: Record<string,string[]>;
  identidade: IdentidadeFechamentoPublico;
  cliente: DadosClienteFechamentoPublico;
  aniversariante: AniversarianteFechamentoPublico;
  responsavelAdicionalNome?: string | null;
  requestId?: string | null;
  ip?: string | null;
  userAgent?: string | null;
  /** Empresa do endereço público: o pacote precisa ser dela (segunda barreira; a rota já buscou o pacote nela). */
  empresaEsperada?: string;
  /**
   * S-D (D5/R-D1): salão de preferência escolhido na tela "Conheça os salões". Conferido de novo sob a trava da data,
   * antes do INSERT: pronto e publicado, do escopo, do pacote, permitido no horário, comporta e LIVRE. Qualquer falha =
   * 409 SALAO_INDISPONIVEL sem gravar nada e sem trocar por outro. Não ocupa a agenda.
   */
  salaoPreferido?: string | null;
  /**
   * Endereço público de uma empresa (/b/<código>): CPF usado em cadastro de OUTRA empresa não é revelado nem
   * bloqueia; enquanto o índice global existir (antes da 076), o cliente novo nasce sem CPF, com nota interna neutra.
   */
  cpfSemRevelarCadastro?: boolean;
};

/** Dados do pedido público que os auxiliares de cadastro usam (fluxo comum e conclusão da proposta negociada). */
export type ContextoCadastroPublico = Pick<CriarFechamentoPublicoInput, "identidade" | "requestId" | "ip" | "userAgent" | "cpfSemRevelarCadastro">;

export type CriarFechamentoPublicoResult = CriarFechamentoComercialResult & {
  cliente: {
    novo: boolean;
    cadastroCompletoParaContrato: boolean;
    camposFaltantesParaContrato: Array<{ campo: string; label: string }>;
    cadastroAtualizado: boolean;
  };
  aniversariante: {
    novo: boolean;
  };
};

function snapshotCliente(cliente: ClienteRecord) {
  return {
    nomeCompleto: cliente.nomeCompleto,
    cpf: cliente.cpf,
    rg: cliente.rg,
    telefone: cliente.telefone,
    whatsapp: cliente.whatsapp,
    email: cliente.email,
    cep: cliente.cep,
    logradouro: cliente.logradouro,
    numero: cliente.numero,
    complemento: cliente.complemento,
    bairro: cliente.bairro,
    cidade: cliente.cidade,
    uf: cliente.uf,
  };
}

function diffCliente(before: ClienteRecord, after: ClienteRecord) {
  const antes = snapshotCliente(before);
  const depois = snapshotCliente(after);
  const dadosAntes: Record<string, unknown> = {};
  const dadosDepois: Record<string, unknown> = {};

  for (const key of Object.keys(antes) as Array<keyof typeof antes>) {
    if (antes[key] !== depois[key]) {
      dadosAntes[key] = antes[key];
      dadosDepois[key] = depois[key];
    }
  }

  return {
    dadosAntes,
    dadosDepois,
    camposAlterados: Object.keys(dadosDepois),
  };
}

const ehPj = (dados: DadosClienteFechamentoPublico) => Boolean(dados.cnpj?.trim());

export function validarDadosClientePublico(dados: DadosClienteFechamentoPublico) {
  const pj = ehPj(dados);
  validarCadastroBasicoCliente({
    empresaId: null,
    nomeCompleto: dados.nomeCompleto,
    tipoPessoa: pj ? "PJ" : "PF",
    cpf: dados.cpf,
    cnpj: pj ? dados.cnpj : null,
    nomeFantasia: pj ? dados.nomeFantasia : null,
    representanteNome: pj ? dados.representanteNome : null,
    representanteCpf: pj ? dados.representanteCpf : null,
    telefone: dados.telefone,
    whatsapp: dados.whatsapp,
    email: dados.email,
    cep: dados.cep,
    logradouro: dados.logradouro,
    numero: dados.numero,
    complemento: dados.complemento,
    bairro: dados.bairro,
    cidade: dados.cidade,
    uf: dados.uf,
  });

  const camposObrigatorios = [
    ["email", dados.email],
    ["cep", dados.cep],
    ["logradouro", dados.logradouro],
    ["numero", dados.numero],
    ["bairro", dados.bairro],
    ["cidade", dados.cidade],
    ["uf", dados.uf],
  ] as const;

  const faltantes = camposObrigatorios
    .filter(([, valor]) => !valor?.trim())
    .map(([campo]) => campo);

  if ((!pj && !normalizarCpf(dados.cpf)) || faltantes.length > 0) {
    throw new FechamentoServiceError(
      "CADASTRO_INCOMPLETO",
      "Preencha os dados cadastrais obrigatórios antes de continuar.",
      400,
      { campos: faltantes },
    );
  }

  const temContato = Boolean(
    normalizarTelefone(dados.whatsapp) || normalizarTelefone(dados.telefone),
  );
  if (!temContato) {
    throw new FechamentoServiceError(
      "CADASTRO_INCOMPLETO",
      "Informe WhatsApp ou telefone.",
      400,
      { campos: ["contato"] },
    );
  }
}

async function registrarDuplicidadesNovoCliente(
  clienteId: string,
  empresaId: string,
  dados: DadosClienteFechamentoPublico,
  tx: DbExecutor,
) {
  const analise = await analisarCadastroCliente(
    {
      nomeCompleto: dados.nomeCompleto,
      cpf: dados.cpf,
      cnpj: dados.cnpj ?? null,
      telefone: dados.telefone,
      whatsapp: dados.whatsapp,
    },
    empresaId,
    { excluirClienteId: clienteId },
    tx,
  );

  for (const candidato of analise.possiveisDuplicidades) {
    await registrarPossivelDuplicidade(
      {
        clienteUmId: clienteId,
        clienteDoisId: candidato.clienteId,
        motivos: candidato.motivos,
      },
      tx,
    );
  }
}

/**
 * `empresaId` vem do pacote já resolvido por `buscarPacoteAtivoPorId` (fonte transitória do
 * PR-B1, nunca do body) e já foi conferido como não nulo pelo chamador. A consulta de CPF é da
 * mesma empresa; um CPF de outra empresa só aparece como violação do índice global (PR-B2), sem
 * revelar o dono.
 */
/** Exportada para os testes de isolamento do CPF (lib/fechamentos/cpf-empresa-publica.test.ts). */
export async function criarNovoCliente(
  dados: DadosClienteFechamentoPublico,
  input: ContextoCadastroPublico,
  empresaId: string,
  tx: DbExecutor,
) {
  if (ehPj(dados)) return criarNovoClientePj(dados, input, empresaId, tx);
  // PF: nome fantasia e representante, se vierem, são ignorados (não entram no cadastro da pessoa física).
  const cpf = normalizarCpf(dados.cpf);
  // CPF desta empresa: fluxo normal (validar a identidade, que é por empresa). Endereço por empresa: CPF de OUTRA
  // empresa não muda a resposta nem é revelado; antes da 076 (índice global) o cadastro nasce sem CPF.
  const existente = cpf ? await buscarClienteCanonicoPorCpf(cpf, empresaId, tx) : null;
  const cpfOmitido = Boolean(!existente && input.cpfSemRevelarCadastro && cpf && await cpfBloqueadoPorOutraEmpresa(cpf, empresaId, tx));
  if (existente) {
    throw new FechamentoServiceError(
      "CPF_EXISTENTE_REQUER_VALIDACAO",
      "Este CPF já possui cadastro. Confirme sua identidade para usar o cadastro existente.",
      409,
    );
  }

  let cliente: ClienteRecord;
  try {
    cliente = await criarCliente(
      {
        empresaId,
        nomeCompleto: dados.nomeCompleto,
        cpf: cpfOmitido ? null : dados.cpf,
        rg: dados.rg,
        telefone: dados.telefone,
        whatsapp: dados.whatsapp,
        email: dados.email,
        cep: dados.cep,
        logradouro: dados.logradouro,
        numero: dados.numero,
        complemento: dados.complemento,
        bairro: dados.bairro,
        cidade: dados.cidade,
        uf: dados.uf,
        usuarioId: null,
      },
      tx,
    );
  } catch (error) {
    if (INDICES_CPF_CANONICO.some((indice) => isUniqueViolation(error, indice))) {
      // Concorrência rara entre a conferência e a gravação: no endereço por empresa, resposta neutra.
      if (input.cpfSemRevelarCadastro) {
        throw new FechamentoServiceError("PEDIDO_NAO_CONCLUIDO", "Não foi possível concluir agora. Tente novamente em instantes.", 409);
      }
      throw new FechamentoServiceError(
        "CPF_EXISTENTE_REQUER_VALIDACAO",
        "Este CPF já possui cadastro. Confirme sua identidade para usar o cadastro existente.",
        409,
      );
    }
    throw error;
  }

  // A análise usa o CPF informado só dentro desta empresa: duplicidade local vai para a revisão do CRM.
  await registrarDuplicidadesNovoCliente(cliente.id, empresaId, dados, tx);

  await registrarEventoHistorico(
    {
      clienteId: cliente.id,
      clienteOrigemId: cliente.id,
      tipoEvento: "CADASTRO_CRIADO",
      origem: "FECHAMENTO_PUBLICO",
      entidadeTipo: "CLIENTE",
      entidadeId: cliente.id,
      detalhe: cpfOmitido
        ? "Cadastro criado durante Fechamento público. O CPF informado não foi gravado automaticamente; confirme com o cliente."
        : "Cadastro criado durante Fechamento público.",
      metadata: { fluxo: "FECHAMENTO_PUBLICO", ...(cpfOmitido ? { cpfPendenteConfirmacao: true } : {}) },
    },
    tx,
  );

  await registrarAuditoria(
    {
      clienteId: cliente.id,
      atorTipo: "CLIENTE",
      acao: "CLIENTE_CRIADO",
      entidadeTipo: "CLIENTE",
      entidadeId: cliente.id,
      dadosDepois: snapshotCliente(cliente),
      origem: "FECHAMENTO_PUBLICO",
      requestId: input.requestId ?? null,
      ip: input.ip ?? null,
      userAgent: input.userAgent ?? null,
    },
    tx,
  );

  return cliente;
}

const CNPJ_EXISTENTE = () => new FechamentoServiceError(
  "CNPJ_EXISTENTE_REQUER_VALIDACAO",
  "Este CNPJ já possui cadastro. Confirme a identidade para usar o cadastro existente.",
  409,
);

/**
 * Entrega B (decisão de Felipe, 01/11): o fechamento público também cadastra empresa (PJ) nova, só com a 112. O CNPJ é
 * único por empresa (112): CNPJ já cadastrado nesta empresa pede a validação de identidade, como o CPF; de outra empresa
 * não conflita nem é revelado. Razão social = nome; sem CPF e sem RG; representante opcional, como no CRM.
 */
async function criarNovoClientePj(
  dados: DadosClienteFechamentoPublico,
  input: ContextoCadastroPublico,
  empresaId: string,
  tx: DbExecutor,
) {
  if (await buscarClienteCanonicoPorCnpj(dados.cnpj ?? "", empresaId, tx)) throw CNPJ_EXISTENTE();
  let cliente: ClienteRecord;
  try {
    cliente = await criarCliente(
      {
        empresaId,
        tipoPessoa: "PJ",
        nomeCompleto: dados.nomeCompleto,
        cpf: null,
        cnpj: dados.cnpj,
        nomeFantasia: dados.nomeFantasia,
        representanteNome: dados.representanteNome,
        representanteCpf: dados.representanteCpf,
        telefone: dados.telefone,
        whatsapp: dados.whatsapp,
        email: dados.email,
        cep: dados.cep,
        logradouro: dados.logradouro,
        numero: dados.numero,
        complemento: dados.complemento,
        bairro: dados.bairro,
        cidade: dados.cidade,
        uf: dados.uf,
        usuarioId: null,
      },
      tx,
    );
  } catch (error) {
    if (isUniqueViolation(error, INDICE_CNPJ_CANONICO)) throw CNPJ_EXISTENTE();
    throw error;
  }

  await registrarDuplicidadesNovoCliente(cliente.id, empresaId, dados, tx);
  await registrarEventoHistorico(
    {
      clienteId: cliente.id,
      clienteOrigemId: cliente.id,
      tipoEvento: "CADASTRO_CRIADO",
      origem: "FECHAMENTO_PUBLICO",
      entidadeTipo: "CLIENTE",
      entidadeId: cliente.id,
      detalhe: "Cadastro de pessoa jurídica criado durante Fechamento público.",
      metadata: { fluxo: "FECHAMENTO_PUBLICO", tipoPessoa: "PJ" },
    },
    tx,
  );
  await registrarAuditoria(
    {
      clienteId: cliente.id,
      atorTipo: "CLIENTE",
      acao: "CLIENTE_CRIADO",
      entidadeTipo: "CLIENTE",
      entidadeId: cliente.id,
      dadosDepois: { ...snapshotCliente(cliente), tipoPessoa: "PJ", cnpj: cliente.cnpj, nomeFantasia: cliente.nomeFantasia,
        representanteNome: cliente.representanteNome, representanteCpf: cliente.representanteCpf },
      origem: "FECHAMENTO_PUBLICO",
      requestId: input.requestId ?? null,
      ip: input.ip ?? null,
      userAgent: input.userAgent ?? null,
    },
    tx,
  );
  return cliente;
}

export async function atualizarClienteConfirmado(
  cliente: ClienteRecord,
  dados: DadosClienteFechamentoPublico,
  input: ContextoCadastroPublico,
  tx: DbExecutor,
) {
  // Documento do contratante: CPF para PF, CNPJ para PJ. O tipo vem do cadastro comprovado, nunca do formulário.
  const pj = cliente.tipoPessoa === "PJ";
  if (pj || ehPj(dados)) {
    const confere = pj && Boolean(cliente.cnpj) && !normalizarCpf(dados.cpf) && normalizarCnpj(dados.cnpj) === cliente.cnpj;
    if (!confere) {
      throw new FechamentoServiceError(
        "DOCUMENTO_DIVERGENTE_DA_IDENTIDADE",
        "O documento informado não corresponde à identidade validada.",
        409,
      );
    }
  } else {
    const cpfRecebido = normalizarCpf(dados.cpf);
    const cpfAtual = normalizarCpf(cliente.cpf);
    if (!cpfAtual || cpfRecebido !== cpfAtual) {
      throw new FechamentoServiceError(
        "CPF_DIVERGENTE_DA_IDENTIDADE",
        "O CPF informado não corresponde à identidade validada.",
        409,
      );
    }
  }

  if (
    input.identidade.tipo !== "CLIENTE_EXISTENTE" ||
    !input.identidade.atualizarCadastro
  ) {
    return { cliente, atualizado: false };
  }

  // Escrita autorizada pela prova de identidade do próprio cliente, não por Tenant Context.
  const atualizado = await atualizarCliente(
    cliente.id,
    { tipo: "IDENTIDADE", clienteIdComprovado: cliente.id },
    {
      nomeCompleto: dados.nomeCompleto,
      // PJ não tem RG: o campo do formulário é ignorado.
      ...(pj ? {} : { rg: dados.rg }),
      telefone: dados.telefone,
      whatsapp: dados.whatsapp,
      email: dados.email,
      cep: dados.cep,
      logradouro: dados.logradouro,
      numero: dados.numero,
      complemento: dados.complemento,
      bairro: dados.bairro,
      cidade: dados.cidade,
      uf: dados.uf,
      usuarioId: null,
    },
    tx,
  );

  if (!atualizado) {
    throw new FechamentoServiceError(
      "DADOS_INVALIDOS",
      "Não foi possível atualizar o cadastro validado.",
      409,
    );
  }

  const diff = diffCliente(cliente, atualizado);
  if (diff.camposAlterados.length > 0) {
    await registrarEventoHistorico(
      {
        clienteId: atualizado.id,
        clienteOrigemId: atualizado.id,
        tipoEvento: "DADOS_ATUALIZADOS",
        origem: "FECHAMENTO_PUBLICO",
        entidadeTipo: "CLIENTE",
        entidadeId: atualizado.id,
        detalhe: "Dados atualizados por confirmação explícita no Fechamento público.",
        metadata: { camposAlterados: diff.camposAlterados },
      },
      tx,
    );

    await registrarAuditoria(
      {
        clienteId: atualizado.id,
        atorTipo: "CLIENTE",
        acao: "CLIENTE_ATUALIZADO",
        entidadeTipo: "CLIENTE",
        entidadeId: atualizado.id,
        dadosAntes: diff.dadosAntes,
        dadosDepois: diff.dadosDepois,
        justificativa: "Confirmação explícita do Cliente no Fechamento público.",
        origem: "FECHAMENTO_PUBLICO",
        requestId: input.requestId ?? null,
        ip: input.ip ?? null,
        userAgent: input.userAgent ?? null,
      },
      tx,
    );
  }

  return { cliente: atualizado, atualizado: diff.camposAlterados.length > 0 };
}

/** Cadastro do aniversariante e a idade da festa: calculada pela data de nascimento; sem ela, a informada. */
export async function resolverAniversariante(
  cliente: ClienteRecord,
  dados: AniversarianteFechamentoPublico,
  dataFesta: string,
  contexto: ContextoCadastroPublico,
  tx: DbExecutor,
) {
  const erroData = dados.dataNascimento ? erroNascimento(dados.dataNascimento, dataFesta, diaBrasiliaIso(new Date())) : null;
  if (erroData) throw new FechamentoServiceError("DADOS_INVALIDOS", erroData, 400);
  const comIdade = (aniversariante: AniversarianteRecord, novo: boolean) => ({
    aniversariante, novo, idade: idadeDaFesta(aniversariante.dataNascimento, dataFesta)?.idade ?? dados.idadeInformada ?? null,
  });

  if (dados.aniversarianteIdExistente) {
    // A trava vem antes da leitura: a data só é gravada se o cadastro continua sem ela.
    if (dados.dataNascimento)
      await tx.query("SELECT 1 FROM aniversariantes WHERE id = $1::uuid AND cliente_id = $2::uuid FOR NO KEY UPDATE", [dados.aniversarianteIdExistente, cliente.id]);
    const existente = await buscarAniversariantePorId(
      dados.aniversarianteIdExistente,
      tx,
    );

    if (!existente || !existente.ativo || existente.clienteId !== cliente.id) {
      throw new FechamentoServiceError(
        "ANIVERSARIANTE_INVALIDO",
        "O aniversariante selecionado não pertence ao Cliente validado.",
        409,
      );
    }

    if (!dados.dataNascimento || existente.dataNascimento) return comIdade(existente, false);
    return comIdade(await completarNascimento(cliente, existente, dados.dataNascimento, contexto, tx), false);
  }

  if (dados.nome.trim().length < 1) {
    throw new FechamentoServiceError(
      "ANIVERSARIANTE_INVALIDO",
      "Informe o nome do aniversariante.",
      400,
    );
  }

  await bloquearNomeAniversariante(cliente.id, dados.nome, tx);
  const duplicado = await buscarAniversarianteAtivoPorNome(cliente.id, dados.nome, undefined, tx);
  if (duplicado) {
    throw new FechamentoServiceError(
      "ANIVERSARIANTE_INVALIDO",
      "Já existe um aniversariante com este nome. Selecione o cadastro existente para evitar duplicação.",
      409,
      { aniversarianteId: duplicado.id },
    );
  }

  const criado = await criarAniversariante(
    {
      clienteId: cliente.id,
      nome: dados.nome,
      temaPadrao: dados.temaPadrao,
      dataNascimento: dados.dataNascimento,
      usuarioId: null,
    },
    tx,
  );

  await registrarEventoHistorico(
    {
      clienteId: cliente.id,
      clienteOrigemId: cliente.id,
      tipoEvento: "ANIVERSARIANTE_CRIADO",
      origem: "FECHAMENTO_PUBLICO",
      entidadeTipo: "ANIVERSARIANTE",
      entidadeId: criado.id,
      detalhe: "Aniversariante criado durante Fechamento público.",
    },
    tx,
  );

  return comIdade(criado, true);
}

/** Data de nascimento informada pela família num cadastro que ainda não tinha. Não autoriza lembrete (a 160 pede autorização própria). */
async function completarNascimento(
  cliente: ClienteRecord,
  antes: AniversarianteRecord,
  dataNascimento: string,
  contexto: ContextoCadastroPublico,
  tx: DbExecutor,
) {
  const depois = await atualizarAniversariante(antes.id, { dataNascimento, usuarioId: null }, tx);
  if (!depois) throw new FechamentoServiceError("ANIVERSARIANTE_INVALIDO", "O aniversariante selecionado não está mais disponível.", 409);

  await registrarEventoHistorico(
    {
      clienteId: cliente.id,
      clienteOrigemId: cliente.id,
      tipoEvento: "ANIVERSARIANTE_ATUALIZADO",
      origem: "FECHAMENTO_PUBLICO",
      entidadeTipo: "ANIVERSARIANTE",
      entidadeId: antes.id,
      detalhe: "Data de nascimento informada durante Fechamento público.",
    },
    tx,
  );

  await registrarAuditoria(
    {
      clienteId: cliente.id,
      atorTipo: "CLIENTE",
      acao: "ANIVERSARIANTE_ATUALIZADO",
      entidadeTipo: "ANIVERSARIANTE",
      entidadeId: antes.id,
      dadosAntes: { dataNascimento: null },
      dadosDepois: { dataNascimento },
      origem: "FECHAMENTO_PUBLICO",
      requestId: contexto.requestId ?? null,
      ip: contexto.ip ?? null,
      userAgent: contexto.userAgent ?? null,
    },
    tx,
  );

  return depois;
}

export async function resolverResponsavelAdicional(
  cliente: ClienteRecord,
  nome: string | null | undefined,
  input: ContextoCadastroPublico,
  tx: DbExecutor,
) {
  const nomeNormalizado = nome?.trim();
  if (!nomeNormalizado) return null;

  const existente = await buscarResponsavelAtivoPorNome(
    cliente.id,
    nomeNormalizado,
    tx,
  );
  if (existente) return existente;

  const criado = await criarResponsavel(
    {
      clienteId: cliente.id,
      nome: nomeNormalizado,
      usuarioId: null,
    },
    tx,
  );

  await registrarEventoHistorico(
    {
      clienteId: cliente.id,
      clienteOrigemId: cliente.id,
      tipoEvento: "RESPONSAVEL_CRIADO",
      origem: "FECHAMENTO_PUBLICO",
      entidadeTipo: "RESPONSAVEL_ADICIONAL",
      entidadeId: criado.id,
      detalhe: "Responsável adicional criado durante Fechamento público.",
    },
    tx,
  );

  await registrarAuditoria(
    {
      clienteId: cliente.id,
      atorTipo: "CLIENTE",
      acao: "RESPONSAVEL_ADICIONAL_CRIADO",
      entidadeTipo: "RESPONSAVEL_ADICIONAL",
      entidadeId: criado.id,
      dadosDepois: { nome: criado.nome },
      origem: "FECHAMENTO_PUBLICO",
      requestId: input.requestId ?? null,
      ip: input.ip ?? null,
      userAgent: input.userAgent ?? null,
    },
    tx,
  );

  return criado;
}

/**
 * R3-3: trava da cliente no modo que o vínculo de Marketing pede depois (FOR NO KEY UPDATE, conversao.ts:114), tomada
 * antes da trava da data pelos dois criadores públicos (comum e proposta negociada).
 */
export async function travarClienteParaVinculo(tx: DbExecutor, clienteId: string) {
  await tx.query(`SELECT 1 FROM clientes WHERE id = $1::uuid FOR NO KEY UPDATE`, [clienteId]);
}

const salaoIndisponivel = () => new FechamentoServiceError(
  "SALAO_INDISPONIVEL",
  "O salão escolhido não está mais disponível para esta data, horário e número de convidados. Volte e escolha outro salão.",
  409,
);

/**
 * E2b (R2-P2-2): recusa da preferência com combinadosPublicos — o mesmo código SALAO_INDISPONIVEL; `detalhes.motivo` só
 * na recusa com motivo (com a frase dele) e `detalhes.voltarParaSaloes`, que só a E2b manda: o assistente volta à escolha
 * de salões sem pré-selecionar nada. Na E2a (desligado), a resposta continua a de antes, sem detalhes.
 */
export const salaoIndisponivelE2b = (motivo?: MotivoPreferencia) => new FechamentoServiceError(
  "SALAO_INDISPONIVEL",
  motivo ? `${TEXTO_MOTIVO_PREFERENCIA[motivo]} Volte e escolha outro salão.` : salaoIndisponivel().message,
  409,
  motivo ? { motivo, voltarParaSaloes: true } : { voltarParaSaloes: true },
);

/**
 * S-D (R-D1): trava da data → mesma conferência da tela pública (portões) → salão serve ao destino (regra da emissão).
 * E2b: com combinadosPublicos, a decisão é decidirPreferencia (trava compartilhada da configuração → data; recusa
 * genérica ou com motivo; nunca troca de salão). Desligado, o ramo da E2a abaixo, sem a trava compartilhada.
 */
async function conferirSalaoPreferido(tx: DbExecutor, input: CriarFechamentoPublicoInput, empresaId: string) {
  if (!(await preferidoInstalado(tx))) throw salaoIndisponivel();
  if (await combinadosPublicos(tx)) {
    const decisao = await decidirPreferencia(tx, {
      data: input.dataEvento, inicio: input.horarioInicio, fim: input.horarioFim, configuracaoId: input.configuracaoAgendaId,
      pacoteId: input.pacoteId, empresaId, estabelecimentoId: input.estabelecimentoId ?? null, convidados: input.convidados,
    }, input.salaoPreferido!);
    if (decisao.resultado === "RECUSA_COM_MOTIVO") throw salaoIndisponivelE2b(decisao.motivo);
    if (decisao.resultado !== "ACEITA") throw salaoIndisponivelE2b();
    return;
  }
  await adquirirLockConfirmacaoAgenda(input.dataEvento, tx);
  const escopo = { empresaId, estabelecimentoId: input.estabelecimentoId ?? null };
  try {
    const prontos = await saloesProntosPublicos(tx, escopo);
    if (!prontos.some((s) => s.id === input.salaoPreferido)) throw salaoIndisponivel();
  } catch (erro) {
    if (erro instanceof SalaoPublicoIndisponivel) throw salaoIndisponivel();
    throw erro;
  }
  const serve = await salaoServeNoDestino(tx, {
    data: input.dataEvento, inicio: input.horarioInicio, fim: input.horarioFim, configuracaoId: input.configuracaoAgendaId,
    pacoteId: input.pacoteId, empresaId, estabelecimentoId: input.estabelecimentoId ?? null, convidados: input.convidados,
  }, input.salaoPreferido!);
  if (!serve) throw salaoIndisponivel();
}

export async function criarFechamentoPublicoComIdentidade(
  input: CriarFechamentoPublicoInput,
  customDb?: DbExecutor,
): Promise<CriarFechamentoPublicoResult> {
  validarDadosClientePublico(input.cliente);

  const executar = async (tx: DbExecutor) => {
    const pacoteV1 = await buscarPacoteAtivoPorId(input.pacoteId, tx);
    // Qualquer pacote ativo da empresa (inclusive "Novo pacote", P_…): a rota já restringiu o endereço atual aos sete
    // e resolveu o pacote pelo código NA empresa do endereço; aqui, a segunda barreira confere essa empresa.
    if (!pacoteV1 || (input.empresaEsperada !== undefined && (pacoteV1.empresaId ?? null) !== input.empresaEsperada)) {
      throw new FechamentoServiceError(
        "PACOTE_FORA_ESCOPO_V1",
        "O pacote selecionado ainda não está disponível para fechamento online.",
        409,
      );
    }
    // Fonte transitória do tenant neste fluxo: a empresa do pacote já resolvido por UUID.
    // Pacote sem empresa (legado) não gera associação nova (a 054 também recusa no banco).
    const empresaDoPacote = pacoteV1.empresaId ?? null;
    if (!empresaDoPacote) {
      throw new FechamentoServiceError(
        "PACOTE_FORA_ESCOPO_V1",
        "O pacote selecionado ainda não está disponível para fechamento online.",
        409,
      );
    }
    // Liberar agenda com mais de um salão (rev. 3): empresa → configuração da agenda → resto como hoje.
    await travarConfiguracaoAgenda(tx, empresaDoPacote, { modo: "COMPARTILHADA", linha: "KEY_SHARE" });

    // Entrega B: PJ (cadastro existente ou empresa nova) só com a 112.
    if (ehPj(input.cliente) && !(await pessoaJuridicaDisponivel(tx))) {
      throw new FechamentoServiceError("PJ_INDISPONIVEL", "Pessoa jurídica ainda não está disponível nesta instalação.", 409, { motivo: "MIGRACAO_PENDENTE" });
    }

    let cliente: ClienteRecord;
    let clienteNovo = false;
    let cadastroAtualizado = false;
    let provaToken: string | null = null;
    let identityService: ReturnType<typeof criarIdentityServiceComAmbiente> | null = null;

    if (input.identidade.tipo === "CLIENTE_EXISTENTE") {
      provaToken = input.identidade.provaToken.trim();
      if (provaToken.length < 32) {
        throw new FechamentoServiceError(
          "IDENTIDADE_OBRIGATORIA",
          "Confirme sua identidade antes de concluir o Fechamento.",
          401,
        );
      }

      // Nenhum envio ocorre neste fluxo; a função vazia existe somente porque
      // o mesmo IdentityService concentra resolução e consumo da prova.
      identityService = criarIdentityServiceComAmbiente(async () => {});
      const resolvida = await identityService.resolverClientePorProva(provaToken, tx);
      const canonico = await buscarClienteCanonicoPorId(resolvida.clienteId, tx);
      if (!canonico) {
        throw new FechamentoServiceError(
          "IDENTIDADE_OBRIGATORIA",
          "O Cliente validado não está mais disponível.",
          409,
        );
      }
      // A prova identifica a pessoa, não concede tenant: o cadastro comprovado só entra em
      // fechamento da própria empresa. Legado sem empresa não recebe associação nova.
      if (canonico.empresaId === null || canonico.empresaId !== empresaDoPacote) {
        throw new FechamentoServiceError(
          "EMPRESA_INCOMPATIVEL",
          "Este cadastro não pode ser usado nesta contratação. Fale com a equipe.",
          409,
        );
      }

      const atualizacao = await atualizarClienteConfirmado(
        canonico,
        input.cliente,
        input,
        tx,
      );
      cliente = atualizacao.cliente;
      cadastroAtualizado = atualizacao.atualizado;
    } else {
      cliente = await criarNovoCliente(input.cliente, input, empresaDoPacote, tx);
      clienteNovo = true;
    }
    await exigirModeloCompativelNoFechamento(tx, cliente);
    // R3-3 (fechamento negociado): a trava da cliente, no modo do vínculo de Marketing (conversao.ts), vem ANTES da trava
    // da data, como na conclusão da proposta negociada. Sem isso, as duas conclusões da mesma cliente na mesma data podiam
    // travar em ordem inversa (40P01). Não muda resultado, só a ordem das travas.
    await travarClienteParaVinculo(tx, cliente.id);

    const aniversariante = await resolverAniversariante(
      cliente,
      { ...input.aniversariante, idadeInformada: input.idadeAniversarianteEvento },
      input.dataEvento,
      input,
      tx,
    );

    const responsavelAdicional = await resolverResponsavelAdicional(
      cliente,
      input.responsavelAdicionalNome,
      input,
      tx,
    );

    const escolhasResolvidas = await resolverEscolhasBuffet(tx, input.pacoteId, input.escolhasBuffet, input.buffetStatus);
    if (input.salaoPreferido) await conferirSalaoPreferido(tx, input, empresaDoPacote);
    const fechamento = await criarFechamentoComercial(
      {
        dataEvento: input.dataEvento,
        horarioInicio: input.horarioInicio,
        horarioFim: input.horarioFim,
        configuracaoAgendaId: input.configuracaoAgendaId,
        pacoteId: input.pacoteId,
        estabelecimentoId: input.estabelecimentoId,
        convidados: input.convidados,
        adicionais: input.adicionais,
        totalExibidoCentavos: input.totalExibidoCentavos,
        origemFechamento: "CLIENTE",
        clienteId: cliente.id,
        aniversarianteId: aniversariante.aniversariante.id,
        iniciadoPorUsuarioId: null,
        usuarioResponsavelId: null,
        responsavelAdicionalId: responsavelAdicional?.id ?? null,
        idadeAniversarianteEvento: aniversariante.idade,
        temaFesta: input.temaFesta,
        formaPagamentoPretendida: input.formaPagamentoPretendida,
        condicaoPixPretendida: input.condicaoPixPretendida,
        descontoFormaPagamentoExibido: input.descontoFormaPagamentoExibido,
        somaDescontoDiaExibida: input.somaDescontoDiaExibida,
        valorFinalExibidoCentavos: input.valorFinalExibidoCentavos,
        alteracoesPacote: input.alteracoesPacote,
        observacoesCliente: input.observacoesCliente,
        buffetSalgados: input.buffetSalgados,
        buffetBebidas: input.buffetBebidas,
        buffetDoces: input.buffetDoces,
        buffetBolo: input.buffetBolo,
        buffetOutros: input.buffetOutros,
        buffetLembrancinha: input.buffetLembrancinha,
        buffetEmpratado: input.buffetEmpratado,
        buffetBombom: input.buffetBombom,
        motivoNegociacao: input.motivoNegociacao,
        observacoesNegociacao: input.observacoesNegociacao,
        observacoesEquipe: input.observacoesEquipe,
        buffetStatus: input.buffetStatus,
        ...(escolhasResolvidas ? { ...escolhasResolvidas.campos,
          buffetOutros: [input.buffetOutros, escolhasResolvidas.outros].filter(Boolean).join("; ") || null } : {}),
      },
      tx,
    );

    if (escolhasResolvidas) await gravarEscolhasBuffet(tx, fechamento.fechamento.id, escolhasResolvidas);
    if (input.salaoPreferido) {
      // A trava da data segue com esta transação: nada ocupa o salão entre a conferência e o COMMIT pelo caminho do app.
      await tx.query(`UPDATE fechamentos SET salao_preferido_id = $2::uuid WHERE id = $1::uuid`, [fechamento.fechamento.id, input.salaoPreferido]);
    }

    if (provaToken && identityService) {
      await identityService.consumirProvaParaFechamento(
        provaToken,
        fechamento.fechamento.id,
        tx,
      );
    }

    await registrarEventoHistorico(
      {
        clienteId: cliente.id,
        clienteOrigemId: cliente.id,
        tipoEvento: "FECHAMENTO_CRIADO",
        origem: "FECHAMENTO_PUBLICO",
        entidadeTipo: "FECHAMENTO",
        entidadeId: fechamento.fechamento.id,
        detalhe: "Fechamento público criado e vinculado ao CRM.",
        metadata: {
          status: fechamento.fechamento.status,
          aniversarianteId: aniversariante.aniversariante.id,
        },
      },
      tx,
    );

    const faltantes = camposFaltantesParaContrato(cliente);

    return {
      ...fechamento,
      cliente: {
        novo: clienteNovo,
        cadastroCompletoParaContrato: faltantes.length === 0,
        camposFaltantesParaContrato: faltantes,
        cadastroAtualizado,
      },
      aniversariante: {
        novo: aniversariante.novo,
      },
    };
  };

  if (customDb) return executar(customDb);
  return withTransaction(executar);
}
