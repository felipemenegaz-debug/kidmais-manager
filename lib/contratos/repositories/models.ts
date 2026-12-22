export type ContratoStatus =
  | "AGUARDANDO_ASSINATURA"
  | "ASSINADO"
  | "CANCELADO";

/** `CONFERENCIA_PAPEL`: contrato histórico assinado em papel (061); nunca é aceite eletrônico. */
export type ContratoAceiteMetodo = "OTP" | "CONFERENCIA_PAPEL" | "PAPEL_CLIENTE";

export type ContratoVersaoStatus =
  | "ATIVA"
  | "SUBSTITUIDA"
  | "ASSINADA"
  | "CANCELADA";

export type ContratoRecord = {
  id: string;
  fechamentoId: string;
  status: ContratoStatus;
  versaoAtual: number;
  criadoPorUsuarioId: string | null;
  assinadoEm: string | null;
  canceladoEm: string | null;
  criadoEm: string;
  atualizadoEm: string;
};

export type ComposicaoPacoteAplicada = {
  tipo: "INCLUSO" | "BUFFET" | "ITEM";
  codigo: string;
  nome: string;
  modoItens: "TODOS_ATIVOS" | "SELECIONADOS" | null;
  escolhasMin: number | null;
  escolhasMax: number | null;
};

export type PacoteAplicadoContrato = {
  snapshotId: string;
  pacoteId: string;
  codigo: string;
  nome: string;
  descricao: string | null;
  duracaoMinutos: number | null;
  tabelaPreco: {
    id: string;
    codigo: string;
    nome: string;
  };
  composicao: ComposicaoPacoteAplicada[];
};

export type ContratoSnapshotV1 = {
  schemaVersao: 1;
  fechamento: {
    id: string;
    status: string;
    origem: string;
  };
  contratante: {
    clienteId: string;
    /** PJ: a razão social. */
    nomeCompleto: string;
    /** PJ: vazio (o documento da PJ é o CNPJ). */
    cpf: string;
    /** 112 (Entrega B): só existe na PJ. Ausente = PF, e o snapshot PF fica igual ao anterior. */
    tipoPessoa?: "PJ";
    cnpj?: string;
    razaoSocial?: string | null;
    nomeFantasia?: string | null;
    /** Texto contratual ("neste ato representada por"), nunca identidade nem chave de acesso. */
    representante?: { nome: string; cpf: string | null } | null;
    rg: string | null;
    telefone: string | null;
    whatsapp: string | null;
    /** Nulo só em contrato histórico (importação) sem e-mail; o fechamento nativo exige e-mail. */
    email: string | null;
    /** Nulo só em contrato histórico (importação) sem endereço; nunca um endereço parcial. */
    endereco: {
      cep: string | null;
      logradouro: string;
      numero: string;
      complemento: string | null;
      bairro: string;
      cidade: string;
      uf: string;
    } | null;
  };
  responsavelAdicional: {
    id: string;
    nome: string;
    cpf: string | null;
    telefone: string | null;
    whatsapp: string | null;
    email: string | null;
    relacao: string | null;
  } | null;
  aniversariante: {
    id: string;
    nome: string;
    dataNascimento: string | null;
    idadeNoEvento: number | null;
    temaFesta: string | null;
  };
  evento: {
    data: string;
    horarioInicio: string;
    horarioFim: string;
    pacote: {
      id: string;
      codigo: string;
      nome: string;
      duracaoMinutos: number | null;
    };
    convidados: number;
    convidadosFaturados: number;
  };
  contratacao: {
    adicionais: Array<{
      adicionalId: string;
      nome: string;
      unidadeCobranca: string;
      quantidade: number;
      valorUnitario: number;
      valorTotal: number;
      observacoes: string | null;
    }>;
    alteracoesPacote: string | null;
    observacoesCliente: string | null;
    observacoesEquipe: string | null;
    buffet: {
      status: "PENDENTE" | "DEFINIDO";
      salgados: string | null;
      bebidas: string | null;
      doces: string | null;
      bolo: string | null;
      outros: string | null;
lembrancinha?: string | null;
empratado?: string | null;
bombom?: string | null;
    };
  };
  comercial: {
    tabelaPreco: {
      id: string;
      codigo: string;
      nome: string;
    };
    categoriaHorario: string;
    categoriaPrecoAplicada: string;
    valorPacoteBase: number;
    descontoPercentual: number;
    valorDescontoPacote: number;
    valorPacoteAplicado: number;
    valorAdicionais: number;
    valorTabela: number;
    valorNegociado: number | null;
    valorAprovado: number | null;
    valorFinalContrato: number;
    valorBaseComercial?: number;
    descontoFormaPagamentoPercentual?: number;
    valorDescontoFormaPagamento?: number;
    /** Só quando o Pix somou com o desconto do pacote: o valor cheio sobre o qual o percentual incidiu. */
    baseDescontoFormaPagamento?: number;
    condicaoPagamento?: import("../../comercial/condicao-pagamento").CondicaoPagamento;
    formaPagamentoPretendida: string | null;
    /** 151 (R2-12): só no fechamento negociado. Ausente = tabela (ou importação histórica; ver basePrecoDoSnapshot). */
    basePreco?: "NEGOCIADA";
    negociada?: import("../services/negociada-snapshot").ComercialNegociado;
  };
};

export type ContratoSnapshotV2 = Omit<ContratoSnapshotV1, "schemaVersao"> & {
  schemaVersao: 2;
  pacoteAplicado: PacoteAplicadoContrato;
};

/**
 * S-E (plano S-E/S-D rev. 4.1, R-E1/R-E4/R4-E2): emitido só em agenda POR_SALAO. É o V1 com a fotografia do pacote quando
 * existir (como no V2) e, no evento, o salão e o horário configurado CONGELADOS na emissão (cópia; rename posterior não
 * muda o documento). `salao` nulo = nenhum salão fixado. V1/V2 continuam como estão.
 */
export type ContratoSnapshotV3 = Omit<ContratoSnapshotV1, "schemaVersao" | "evento"> & {
  schemaVersao: 3;
  pacoteAplicado?: PacoteAplicadoContrato;
  evento: ContratoSnapshotV1["evento"] & {
    configuracaoAgendaId: string;
    salao: { id: string; nome: string } | null;
  };
};

export type ContratoSnapshot = ContratoSnapshotV1 | ContratoSnapshotV2 | ContratoSnapshotV3;

/** Salão fixado no documento: só V3 com salão; V1/V2 (e V3 sem salão) não fixam salão. */
export function salaoDoSnapshot(snapshot: ContratoSnapshot): { id: string; nome: string } | null {
  return snapshot.schemaVersao === 3 ? snapshot.evento.salao : null;
}

/** "salão Jardim" / "Salão Jardim"; nome cadastrado que já começa com "Salão" fica como está (sem "salão Salão"). */
export function rotuloSalao(nome: string, inicioDeFrase = false) {
  const n = nome.trim();
  return /^sal[aã]o(\s|$)/i.test(n) ? n : `${inicioDeFrase ? "Salão" : "salão"} ${n}`;
}

/** Fotografia comercial do pacote (V2 sempre; V3 quando a emissão tinha fotografia). */
export function pacoteAplicadoDoSnapshot(snapshot: ContratoSnapshot): PacoteAplicadoContrato | null {
  return snapshot.schemaVersao === 2 ? snapshot.pacoteAplicado : snapshot.schemaVersao === 3 ? snapshot.pacoteAplicado ?? null : null;
}

export type ContratoVersaoRecord = {
  id: string;
  contratoId: string;
  numeroVersao: number;
  status: ContratoVersaoStatus;
  snapshotSchemaVersao: number;
  snapshot: ContratoSnapshot;
  snapshotHash: string;
  motivoNovaVersao: string | null;
  geradoPorUsuarioId: string | null;
  documentoTemplateVersao: number | null;
  documentoPdfHash: string | null;
  aceiteMetodo: ContratoAceiteMetodo | null;
  criadoEm: string;
  substituidoEm: string | null;
  assinadoEm: string | null;
};

export type ReferenciasComerciaisContrato = {
  pacoteId: string;
  pacoteCodigo: string;
  pacoteNome: string;
  pacoteDuracaoMinutos: number | null;
  tabelaPrecoId: string;
  tabelaPrecoCodigo: string;
  tabelaPrecoNome: string;
};
