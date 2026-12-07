export type ConfiguracaoAgendaRecord = {
  id: string;
  codigo: string;
  nome: string;
  horarioInicioPadrao: string;
  horarioFimPadrao: string;
  /** H-2: minutos antes do início padrão (tolerancia_inicio_minutos). */
  toleranciaInicioMinutos: number;
  /**
   * H-2 (143): minutos depois, já resolvido como coalesce(depois, antes) pelo repositório. Opcional só para registros
   * montados em memória (regras, testes antigos): ausente = igual ao antes.
   */
  toleranciaInicioDepoisMinutos?: number;
  passoInicioMinutos: number;
  ordemExibicao: number;
  ativo: boolean;
  /** 093: dias ISO (1 = segunda) em que o horário existe; null = todos. */
  diasSemana?: number[] | null;
  /** 093: a partir desta data (inclusive) o horário não é mais oferecido. */
  desativadoAPartirDe?: string | null;
};

export type BloqueioAgendaRecord = {
  id: string;
  data: string;
  diaInteiro: boolean;
  horarioInicio: string | null;
  horarioFim: string | null;
  motivo: string;
  observacoes: string | null;
  criadoPorUsuarioId: string | null;
  ativo: boolean;
  criadoEm: string;
  atualizadoEm: string;
  /** 062: null = alcance anterior (global para empresa; empresa inteira para unidade). */
  empresaId?: string | null;
  estabelecimentoId?: string | null;
  alcance?: AlcanceBloqueio;
};

/** GLOBAL = bloqueio anterior à 062 sem dono resolvido (vale para todas as empresas). */
export type AlcanceBloqueio = "GLOBAL" | "EMPRESA" | "UNIDADE";

export type CriarBloqueioAgendaInput = {
  data: string;
  diaInteiro?: boolean;
  horarioInicio?: string | null;
  horarioFim?: string | null;
  motivo: string;
  observacoes?: string | null;
  usuarioId?: string | null;
  /** Empresa comprovada pelo Tenant Context (gravada só com a 062 instalada). */
  empresaId?: string | null;
  estabelecimentoId?: string | null;
};


/** 094: regra de capacidade do escopo (093). null = regra de antes (qualquer sobreposição é conflito). */
export type RegraCapacidadeAgenda = {
  /** 093/2c-2: no modo livre, o horário técnico substitui os horários fixos no cálculo. */
  modo?: "FIXO" | "LIVRE";
  horarioLivre?: ConfiguracaoAgendaRecord | null;
  capacidadeTipo: "POR_HORARIO" | "POR_SALAO";
  limiteFestasDia: number | null;
  intervaloMinimoMinutos: number;
  capacidadePorHorario: Record<string, number>;
  saloesPorHorario: Record<string, string[]>;
  /** Salões candidatos do escopo: com a 098, só os elegíveis (ativos e, se combinados, com todos os membros ativos). */
  saloesDoEscopo: string[];
  /** 098: conjunto de salões simples de cada salão do escopo (combinado = membros). Ausente = cada salão é ele mesmo. */
  conjuntos?: Record<string, string[]>;
  /** S-C: convidados que cada salão comporta (093); null = sem limite. Ausente = regra sem capacidade por salão. */
  capacidadePorSalao?: Record<string, number | null>;
  /** S-D (R3-E5): mínimo de convidados de cada salão (102); null = sem mínimo. Ausente = antes da 102. */
  minimoPorSalao?: Record<string, number | null>;
};

export type OcupacaoConfirmadaRecord = {
  fechamentoId: string;
  data: string;
  horarioInicio: string;
  horarioFim: string;
  /**
   * F4a (21.14.5): origem da ocupação, como a função de ocupações devolve (CONFIRMADA, PRE_RESERVA, REVISAO_DESTINO,
   * RESERVA_CONTRATO...). O repositório sempre preenche; ausente (fixtures antigos), nada é excluído por origem.
   */
  origem?: string;
  /** 094: horário e salão da ocupação. */
  configuracaoAgendaId?: string | null;
  salaoId?: string | null;
};
