import type { AdicionalSelecionadoInput, ResumoComercial } from "../../comercial/services";
import type { PretensaoPixInput } from "../../comercial/condicao-pagamento";
import type {
  AprovacaoNegociacaoRecord,
  BuffetStatus,
  FechamentoAdicionalRecord,
  FechamentoRecord,
  FormaPagamentoPretendida,
  OrigemFechamento,
} from "../repositories";

export type CriarFechamentoComercialInput = {
  dataEvento: string;
  horarioInicio: string;
  horarioFim: string;
  configuracaoAgendaId: string;
  pacoteId: string;
  /** Unidade (062), já conferida contra a empresa comprovada. Ausente: o banco preenche se a empresa tiver uma só. */
  estabelecimentoId?: string | null;
  convidados: number;
  adicionais?: AdicionalSelecionadoInput[];

  /** Valor efetivamente proposto pelo cliente/atendimento. */
  valorProposto?: number;
  totalExibidoCentavos?: number;
  /** Painel: total de TABELA que a prévia mostrou (centavos). Diferente do recalculado = 409 TOTAL_TABELA_MUDOU; nunca vira valor gravado. */
  totalTabelaVistoCentavos?: number;

  origemFechamento: OrigemFechamento;
  clienteId?: string | null;
  aniversarianteId?: string | null;
  iniciadoPorUsuarioId?: string | null;
  usuarioResponsavelId?: string | null;
  responsavelAdicionalId?: string | null;
  idadeAniversarianteEvento?: number | null;
  temaFesta?: string | null;
  formaPagamentoPretendida?: FormaPagamentoPretendida | null;
  condicaoPixPretendida?: PretensaoPixInput | null;
  /** Percentual que a tela mostrou para a forma escolhida; diferente da regra vigente = 409 REGRAS_PAGAMENTO_MUDARAM. */
  descontoFormaPagamentoExibido?: number;
  /** A tela somou o Pix ao desconto do dia? Diferente da opção vigente (177) = 409 REGRAS_PAGAMENTO_MUDARAM. Ausente = não confere. */
  somaDescontoDiaExibida?: boolean;
  /** O valor final mostrado para a forma escolhida, em centavos; diferente do recalculado na criação = 409 REGRAS_PAGAMENTO_MUDARAM. */
  valorFinalExibidoCentavos?: number;
  alteracoesPacote?: string | null;
  observacoesCliente?: string | null;
  buffetSalgados?: string | null;
  buffetBebidas?: string | null;
  buffetDoces?: string | null;
  buffetBolo?: string | null;
  buffetOutros?: string | null;
  buffetLembrancinha?: string | null;
  buffetEmpratado?: string | null;
  buffetBombom?: string | null;

  motivoNegociacao?: string | null;
  observacoesNegociacao?: string | null;
  observacoesEquipe?: string | null;
  buffetStatus?: BuffetStatus;
};

export type CriarFechamentoComercialResult = {
  fechamento: FechamentoRecord;
  adicionais: FechamentoAdicionalRecord[];
  aprovacaoNegociacao: AprovacaoNegociacaoRecord | null;
  resumoComercial: ResumoComercial;
  negociacaoNecessaria: boolean;
};
