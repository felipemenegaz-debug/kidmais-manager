import type {
  AdicionalComPrecoRecord,
  CategoriaHorario,
  EstadoElegibilidadePacote,
  PacoteRecord,
  PrecoPacoteRecord,
  RegraDescontoPacoteRecord,
  TabelaPrecoRecord,
  UnidadeCobrancaAdicional,
} from "../repositories";

export type ObterContextoComercialInput = {
  data: string;
  configuracaoAgendaId: string;
  empresaId?: string | null;
  tabelaPrecoId?: string | null;
};

export type ContextoComercial = {
  tabelaPreco: TabelaPrecoRecord;
  categoriaHorario: CategoriaHorario;
};

export type PrecificarPacoteInput = ObterContextoComercialInput & {
  pacoteId: string;
  convidados: number;
};

export type DescontoAplicado = {
  aplicado: boolean;
  regraId: string | null;
  codigo: string | null;
  titulo: string | null;
  /** Soma do desconto do dia com o da promoção (154), com teto de 50%. */
  percentual: number;
  valor: number;
  /** Só o desconto do dia da semana (regra de `regras_desconto_pacote`); ausente = cotação anterior à 154. */
  percentualDia?: number;
  /** Promoção de pacote somada (154); null/ausente = nenhuma. */
  promocao?: { id: string; nome: string; percentual: number } | null;
  /** Revisão da mesma festa manteve o percentual gravado (manterDescontoDoDia): a origem é a da fotografia vigente. */
  origemGravada?: boolean;
};

export type ResultadoPrecoPacote = {
  pacote: PacoteRecord;
  tabelaPreco: TabelaPrecoRecord;
  categoriaHorario: CategoriaHorario;
  elegibilidade: EstadoElegibilidadePacote;
  convidadosInformados: number;
  convidadosFaturados: number;
  minimoFaturavelAplicado: boolean;
  precoRegra: PrecoPacoteRecord;
  valorTabelaBase: number;
  desconto: DescontoAplicado;
  valorTabelaAplicado: number;
};

export type AdicionalSelecionadoInput = {
  codigo: string;
  quantidade?: number;
  /** Itens do buffet escolhidos no adicional de categoria (070). */
  escolhas?: string[];
};

export type PrecificarAdicionaisInput = {
  data: string;
  convidados: number;
  itens: AdicionalSelecionadoInput[];
  empresaId?: string | null;
  tabelaPrecoId?: string | null;
};

export type AdicionalPrecificado = {
  adicionalId: string;
  codigo: string;
  nome: string;
  categoria: string;
  unidadeCobranca: UnidadeCobrancaAdicional;
  precoRegraId: string;
  quantidade: number;
  valorUnitarioAplicado: number;
  valorTotal: number;
};

export type ResultadoAdicionais = {
  tabelaPreco: TabelaPrecoRecord;
  convidados: number;
  itens: AdicionalPrecificado[];
  valorTotal: number;
};

export type CalcularResumoComercialInput = PrecificarPacoteInput & {
  adicionais?: AdicionalSelecionadoInput[];
  /**
   * Empresa já gravada no fechamento (lida do banco, nunca do pedido).
   * Quando informada, o pacote tem de ser dessa empresa; `null` é o legado sem empresa.
   */
  empresaEsperada?: string | null;
};

export type ResumoComercial = {
  pacote: ResultadoPrecoPacote;
  adicionais: ResultadoAdicionais;
  valorTabelaPacoteBase: number;
  valorDescontoPacote: number;
  valorTabelaPacoteAplicado: number;
  valorAdicionais: number;
  valorTotalTabela: number;
};

export type CatalogoAdicionaisInput = {
  data: string;
  convidados: number;
  codigos?: string[];
  empresaId?: string | null;
};

export type CatalogoAdicionais = {
  tabelaPreco: TabelaPrecoRecord;
  convidados: number;
  itens: AdicionalComPrecoRecord[];
};

export type PacoteComercialResumo = {
  pacote: PacoteRecord;
  elegibilidade: EstadoElegibilidadePacote | null;
  regraElegibilidadeId: string | null;
};

export type ListarPacotesComerciaisInput = ObterContextoComercialInput;

export type RegraDescontoSelecionada = RegraDescontoPacoteRecord | null;
