/**
 * Fechamento negociado (etapa 3): formulário do editor ↔ entrada das rotas (lib/fechamentos/propostas/esquemas.ts).
 * Funções puras, sem React, para a tela e os testes. Dinheiro digitado em reais ("1.234,56" ou "1234.56") vira centavos
 * inteiros; a validade digitada no horário de Brasília (qualquer que seja o fuso do dispositivo) vira ISO com fuso.
 */

export type Cobranca = 'POR_CONVIDADO' | 'VALOR_FECHADO';
export type FormaPagamento = 'PIX_AVISTA' | 'PIX_PARCELADO' | 'CARTAO_CIELO';
/** `escolhas`: itens já gravados num adicional de categoria do buffet; a tela não os edita, mas os reenvia intactos. */
export type AdicionalEscolhido = { codigo: string; nome: string; quantidade: string; escolhas?: string[] };

export type Formulario = {
  nomeReferencia: string;
  unidadeId: string;
  data: string;
  /** configuracaoId|inicio|fim|ajusteMinutos do horário escolhido; "" = nenhum. */
  horario: string;
  pacote: string;
  convidados: string;
  minimoFaturavel: string;
  cobranca: Cobranca;
  valor: string;
  adicionais: AdicionalEscolhido[];
  formaPagamento: FormaPagamento;
  pixEntrada: string;
  pixParcela: string;
  pixParcelas: string;
  salaoId: string;
  validaAte: string;
  motivoInterno: string;
};

export const FORMAS: Array<{ valor: FormaPagamento; rotulo: string }> = [
  { valor: 'PIX_AVISTA', rotulo: 'Pix à vista' },
  { valor: 'PIX_PARCELADO', rotulo: 'Pix parcelado' },
  { valor: 'CARTAO_CIELO', rotulo: 'Cartão' },
];

const PACOTES_V1: Array<{ id: string; codigo: string }> = [
  { id: 'pocket', codigo: 'POCKET' },
  { id: 'mini', codigo: 'MINI_FESTA' },
  { id: 'compacta', codigo: 'COMPACTA' },
  { id: 'essencial', codigo: 'ESSENCIAL' },
  { id: 'completa', codigo: 'COMPLETA' },
  { id: 'premium', codigo: 'PREMIUM' },
  { id: 'pizza_party_scienza', codigo: 'PIZZA_PARTY' },
];

/** Pacote congelado (código) → id da lista da tela: o próprio código, ou o id V1 da empresa dona do catálogo antigo. */
export function idDoPacoteNaLista(codigo: string, lista: Array<{ id: string }>) {
  if (lista.some((p) => p.id === codigo)) return codigo;
  const v1 = PACOTES_V1.find((p) => p.codigo === codigo);
  if (v1 && lista.some((p) => p.id === v1.id)) return v1.id;
  return v1?.id ?? codigo;
}

export function horarioDe(configuracaoId: string, inicio: string, fim: string, ajusteMinutos: number) {
  return `${configuracaoId}|${inicio}|${fim}|${ajusteMinutos}`;
}

export function partesDoHorario(horario: string) {
  const [configuracaoId = '', inicio = '', fim = '', ajuste = '0'] = horario.split('|');
  return { configuracaoId, inicio, fim, ajusteMinutos: Number(ajuste) || 0 };
}

/** Tetos do esquema das rotas (lib/fechamentos/propostas/composicao.ts), repetidos aqui para a tela não importar o servidor. */
export const LIMITE_CENTAVOS = 999_999_999_999;
export const LIMITE_CONVIDADOS = 32_767;

/**
 * Formatos de dinheiro aceitos, conferidos ANTES de tirar separadores (r1 Astra P2): só dígitos ("1234"); milhar com
 * ponto, com ou sem centavos ("1.234", "1.234,56"); decimal com vírgula ("1234,56") ou com ponto ("1234.56"). Agrupamento
 * irregular ("1.2,34", "12.34.56", "1,234") é recusado.
 */
const DINHEIRO: Array<{ formato: RegExp; normal: (s: string) => string }> = [
  { formato: /^\d+$/, normal: (s) => s },
  { formato: /^\d{1,3}(\.\d{3})+(,\d{1,2})?$/, normal: (s) => s.replace(/\./g, '').replace(',', '.') },
  { formato: /^\d+,\d{1,2}$/, normal: (s) => s.replace(',', '.') },
  { formato: /^\d+\.\d{1,2}$/, normal: (s) => s },
];

/**
 * Reais digitados → vazio, centavos ou inválido (formato fora da lista acima). r3 (Astra r2 P2): vazio é SÓ texto em
 * branco; aceita um único prefixo "R$" opcional (com ou sem espaço) seguido do número inteiro, sem símbolo nem espaço
 * entre os dígitos ("R$" sozinho, "10R$50", "1 234" e "R$ R$ 10" são inválidos, nunca vazio nem outro valor).
 */
export function lerDinheiro(texto: string): { vazio: true } | { centavos: number } | { invalido: true } {
  const aparado = texto.trim();
  if (!aparado) return { vazio: true };
  const limpo = /^(?:R\$ ?)?(\S+)$/.exec(aparado)?.[1];
  if (!limpo) return { invalido: true };
  const aceito = DINHEIRO.find((d) => d.formato.test(limpo));
  if (!aceito) return { invalido: true };
  const centavos = Math.round(Number(aceito.normal(limpo)) * 100);
  return Number.isSafeInteger(centavos) ? { centavos } : { invalido: true };
}

/** Reais digitados → centavos; vazio ou inválido = null. */
export function centavosDe(texto: string): number | null {
  const lido = lerDinheiro(texto);
  return 'centavos' in lido ? lido.centavos : null;
}

export function reaisDe(centavos: number | null | undefined) {
  if (centavos == null) return '';
  return (centavos / 100).toFixed(2).replace('.', ',');
}

export const brl = (centavos: number) => (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

const dois = (n: number) => String(n).padStart(2, '0');

/**
 * Validade sempre no horário de Brasília (r1 Astra P2), qualquer que seja o fuso do dispositivo: o campo mostra e lê
 * America/Sao_Paulo; a conversão usa o deslocamento do fuso NAQUELE instante (Intl), sem depender do relógio local.
 */
export const FUSO_DA_VALIDADE = 'America/Sao_Paulo';
const PARTES = new Intl.DateTimeFormat('en-US', {
  timeZone: FUSO_DA_VALIDADE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

function partesEmBrasilia(instante: number) {
  const p = Object.fromEntries(PARTES.formatToParts(new Date(instante)).map((x) => [x.type, x.value]));
  return { ano: Number(p.year), mes: Number(p.month), dia: Number(p.day), hora: Number(p.hour), minuto: Number(p.minute), segundo: Number(p.second) };
}

/** Deslocamento (ms) de Brasília em relação a UTC no instante dado (negativo: -3 h). */
function deslocamento(instante: number) {
  const p = partesEmBrasilia(instante);
  return Date.UTC(p.ano, p.mes - 1, p.dia, p.hora, p.minuto, p.segundo) - Math.floor(instante / 1000) * 1000;
}

/** ISO → valor do campo datetime-local, no horário de Brasília. */
export function validadeLocal(iso: string | null | undefined) {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const p = partesEmBrasilia(t);
  return `${p.ano}-${dois(p.mes)}-${dois(p.dia)}T${dois(p.hora)}:${dois(p.minuto)}`;
}

/** Valor do campo datetime-local (horário de Brasília) → ISO em UTC; vazio ou inválido = "". */
export function validadeIso(local: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) return '';
  const [ano, mes, dia, hora, minuto] = m.slice(1).map(Number);
  const comoUtc = Date.UTC(ano, mes - 1, dia, hora, minuto);
  if (Number.isNaN(comoUtc) || new Date(comoUtc).getUTCDate() !== dia || hora > 23 || minuto > 59) return '';
  // Duas passadas: o deslocamento é o do instante resultante (vale também se o fuso voltar a ter horário de verão).
  let instante = comoUtc - deslocamento(comoUtc);
  instante = comoUtc - deslocamento(instante);
  return new Date(instante).toISOString();
}

export function dataCurta(data: string | null | undefined) {
  if (!data) return '';
  const [a, m, d] = data.split('-');
  return a && m && d ? `${d}/${m}/${a}` : data;
}

export function instanteCurto(iso: string | null | undefined) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
}

/** Validade sugerida para proposta nova: daqui a 3 dias (no calendário de Brasília), 23:59 de Brasília. */
export function validadePadrao(agora = new Date()) {
  const p = partesEmBrasilia(agora.getTime() + 3 * 86_400_000);
  return `${p.ano}-${dois(p.mes)}-${dois(p.dia)}T23:59`;
}

export function formularioVazio(inicial?: { unidadeId?: string; data?: string; pacote?: string } | null): Formulario {
  return {
    nomeReferencia: '', unidadeId: inicial?.unidadeId ?? '', data: inicial?.data ?? '', horario: '', pacote: inicial?.pacote ?? '',
    convidados: '', minimoFaturavel: '', cobranca: 'POR_CONVIDADO', valor: '', adicionais: [], formaPagamento: 'PIX_AVISTA',
    pixEntrada: '', pixParcela: '', pixParcelas: '', salaoId: '', validaAte: validadePadrao(), motivoInterno: '',
  };
}

type EntradaSalva = {
  nomeReferencia?: string; unidadeId?: string | null; data?: string; configuracaoId?: string; inicio?: string; fim?: string;
  ajusteMinutos?: number; pacote?: string; convidados?: number; minimoFaturavel?: number;
  cobranca?: { modo: Cobranca; valorPorConvidadoCentavos?: number; valorCentavos?: number };
  adicionais?: Array<{ codigo: string; quantidade: number; escolhas?: string[] }>; formaPagamento?: FormaPagamento;
  condicaoPix?: { entradaCentavos: number | null; parcelaCentavos: number | null; quantidadeParcelas: number | null } | null;
  salaoId?: string | null; validaAte?: string; motivoInterno?: string;
};

export type ConteudoCongelado = {
  nomeReferencia: string; unidade: { id: string; nome: string } | null; data: string; inicio: string; fim: string;
  configuracaoId: string; ajusteMinutos: number; periodoNome?: string | null; salao: { id: string; nome: string } | null;
  pacote: { codigo: string; nome: string }; convidados: { reais: number; minimoFaturavel: number; faturados: number };
  cobranca: { modo: Cobranca; centavos: number };
  composicao: Composicao;
  adicionais: Array<{ codigo: string; nome: string; quantidade: number; valorTotalCentavos: number; escolhas?: string[];
    adicionalId?: string; valorUnitarioCentavos?: number; quantidadeCobrada?: number }>;
  pagamento: { forma: string; descontoPercentual: number; condicaoPix: EntradaSalva['condicaoPix'] };
  referenciaEstrutural?: ReferenciaTabela;
  validaAte: string;
  entrada?: EntradaSalva;
};

export type Composicao = {
  faturados: number; pacoteCentavos: number; adicionaisCentavos: number; totalCentavos: number;
  descontoPercentual: number; descontoCentavos: number; valorContratoCentavos: number;
};

export type ReferenciaTabela = {
  tabelaNome: string; tipoCalculo: string; convidadosMin: number; convidadosMax: number | null;
  categoriaLinha: string; valorLinhaCentavos: number; categoriaHorario: string;
};

/** Formulário a partir do que já está gravado: a entrada do rascunho, ou o conteúdo da vigente. */
export function formularioDaProposta(
  conteudo: ConteudoCongelado, motivoInterno: string | null, validaAte: string | null, pacotes: Array<{ id: string }>,
): Formulario {
  const e = conteudo.entrada;
  if (e) {
    const cob = e.cobranca;
    return {
      nomeReferencia: e.nomeReferencia ?? conteudo.nomeReferencia, unidadeId: e.unidadeId ?? '', data: e.data ?? conteudo.data,
      horario: horarioDe(e.configuracaoId ?? conteudo.configuracaoId, e.inicio ?? conteudo.inicio, e.fim ?? conteudo.fim, e.ajusteMinutos ?? 0),
      pacote: e.pacote ?? idDoPacoteNaLista(conteudo.pacote.codigo, pacotes),
      convidados: String(e.convidados ?? ''), minimoFaturavel: String(e.minimoFaturavel ?? ''),
      cobranca: cob?.modo ?? 'POR_CONVIDADO',
      valor: reaisDe(cob?.modo === 'VALOR_FECHADO' ? cob.valorCentavos : cob?.valorPorConvidadoCentavos),
      adicionais: (e.adicionais ?? []).map((a) => ({
        codigo: a.codigo, quantidade: String(a.quantidade), nome: conteudo.adicionais.find((c) => c.codigo === a.codigo)?.nome ?? a.codigo,
        ...(a.escolhas?.length ? { escolhas: [...a.escolhas] } : {}),
      })),
      formaPagamento: e.formaPagamento ?? 'PIX_AVISTA',
      pixEntrada: reaisDe(e.condicaoPix?.entradaCentavos), pixParcela: reaisDe(e.condicaoPix?.parcelaCentavos),
      pixParcelas: e.condicaoPix?.quantidadeParcelas ? String(e.condicaoPix.quantidadeParcelas) : '',
      salaoId: e.salaoId ?? '', validaAte: validadeLocal(e.validaAte ?? validaAte), motivoInterno: e.motivoInterno ?? motivoInterno ?? '',
    };
  }
  const pix = conteudo.pagamento.condicaoPix;
  return {
    nomeReferencia: conteudo.nomeReferencia, unidadeId: conteudo.unidade?.id ?? '', data: conteudo.data,
    horario: horarioDe(conteudo.configuracaoId, conteudo.inicio, conteudo.fim, conteudo.ajusteMinutos ?? 0),
    pacote: idDoPacoteNaLista(conteudo.pacote.codigo, pacotes),
    convidados: String(conteudo.convidados.reais), minimoFaturavel: String(conteudo.convidados.minimoFaturavel),
    cobranca: conteudo.cobranca.modo, valor: reaisDe(conteudo.cobranca.centavos),
    adicionais: conteudo.adicionais.map((a) => ({
      codigo: a.codigo, nome: a.nome, quantidade: String(a.quantidade), ...(a.escolhas?.length ? { escolhas: [...a.escolhas] } : {}),
    })),
    formaPagamento: (conteudo.pagamento.forma as FormaPagamento) ?? 'PIX_AVISTA',
    pixEntrada: reaisDe(pix?.entradaCentavos), pixParcela: reaisDe(pix?.parcelaCentavos),
    pixParcelas: pix?.quantidadeParcelas ? String(pix.quantidadeParcelas) : '',
    salaoId: conteudo.salao?.id ?? '', validaAte: validadeLocal(validaAte ?? conteudo.validaAte), motivoInterno: motivoInterno ?? '',
  };
}

/** Inteiro digitado (só dígitos) dentro de [min, max]: vazio, valor ou inválido. */
function lerInteiro(texto: string, min: number, max: number): { vazio: true } | { valor: number } | { invalido: true } {
  const t = texto.trim();
  if (!t) return { vazio: true };
  if (!/^\d+$/.test(t)) return { invalido: true };
  const n = Number(t);
  return n >= min && n <= max ? { valor: n } : { invalido: true };
}

/**
 * Condição do Pix parcelado (opcional): campo vazio = não negociado (null); campo preenchido precisa estar no formato e
 * nos limites do esquema (entrada 0 a LIMITE_CENTAVOS, parcela 1 centavo a LIMITE_CENTAVOS, 1 a 60 parcelas). Preenchido
 * inválido nunca vira null: a tela aponta qual corrigir (r1 Astra P2).
 */
export function condicaoPixDoFormulario(f: Pick<Formulario, 'pixEntrada' | 'pixParcela' | 'pixParcelas'>) {
  const problemas: string[] = [];
  const entrada = lerDinheiro(f.pixEntrada);
  const parcela = lerDinheiro(f.pixParcela);
  const quantidade = lerInteiro(f.pixParcelas, 1, 60);
  if ('invalido' in entrada || ('centavos' in entrada && entrada.centavos > LIMITE_CENTAVOS)) problemas.push('entrada do Pix parcelado (valor em reais, ex.: 500,00)');
  if ('invalido' in parcela || ('centavos' in parcela && (parcela.centavos < 1 || parcela.centavos > LIMITE_CENTAVOS))) problemas.push('valor da parcela do Pix (valor em reais acima de zero, ex.: 250,00)');
  if ('invalido' in quantidade) problemas.push('quantidade de parcelas do Pix (número inteiro de 1 a 60)');
  if (problemas.length) return { problemas };
  const condicao = {
    entradaCentavos: 'centavos' in entrada ? entrada.centavos : null,
    parcelaCentavos: 'centavos' in parcela ? parcela.centavos : null,
    quantidadeParcelas: 'valor' in quantidade ? quantidade.valor : null,
  };
  const vazia = condicao.entradaCentavos === null && condicao.parcelaCentavos === null && condicao.quantidadeParcelas === null;
  return { condicao: vazia ? null : condicao };
}

/** Formulário → entrada das rotas, ou a lista do que falta preencher ou corrigir (antes de chamar o servidor). */
export function entradaDoFormulario(f: Formulario): { entrada: Record<string, unknown> } | { faltando: string[] } {
  const faltando: string[] = [];
  const h = partesDoHorario(f.horario);
  const convidadosLido = lerInteiro(f.convidados, 1, LIMITE_CONVIDADOS);
  const minimoLido = f.minimoFaturavel.trim() ? lerInteiro(f.minimoFaturavel, 1, LIMITE_CONVIDADOS) : convidadosLido;
  const valorLido = lerDinheiro(f.valor);
  const validade = validadeIso(f.validaAte);
  const rotuloValor = f.cobranca === 'VALOR_FECHADO' ? 'valor fechado' : 'valor por convidado';
  if (!f.nomeReferencia.trim()) faltando.push('nome de referência');
  if (!f.data) faltando.push('data');
  if (!h.configuracaoId) faltando.push('horário');
  if (!f.pacote) faltando.push('pacote');
  if (!('valor' in convidadosLido)) faltando.push(`convidados (número inteiro de 1 a ${LIMITE_CONVIDADOS})`);
  if (!('valor' in minimoLido)) faltando.push(`mínimo faturável (número inteiro de 1 a ${LIMITE_CONVIDADOS})`);
  if ('vazio' in valorLido) faltando.push(rotuloValor);
  else if (!('centavos' in valorLido) || valorLido.centavos < 1 || valorLido.centavos > LIMITE_CENTAVOS) faltando.push(`${rotuloValor} (valor em reais acima de zero, ex.: 1.234,56)`);
  if (!validade) faltando.push('validade');
  if (f.motivoInterno.trim().length < 3) faltando.push('motivo interno (mínimo de 3 caracteres)');
  const adicionais = f.adicionais.map((a) => {
    const q = lerInteiro(a.quantidade, 1, 10_000);
    return { codigo: a.codigo, quantidade: 'valor' in q ? q.valor : NaN, ...(a.escolhas?.length ? { escolhas: [...a.escolhas] } : {}) };
  });
  if (adicionais.some((a) => Number.isNaN(a.quantidade))) faltando.push('quantidade dos adicionais (número inteiro de 1 a 10000)');
  const pix: { problemas?: string[]; condicao?: Record<string, number | null> | null } =
    f.formaPagamento === 'PIX_PARCELADO' ? condicaoPixDoFormulario(f) : { condicao: null };
  if (pix.problemas) faltando.push(...pix.problemas);
  if (faltando.length || !('valor' in convidadosLido) || !('valor' in minimoLido) || !('centavos' in valorLido) || pix.problemas) return { faltando };
  const convidados = convidadosLido.valor;
  const minimo = minimoLido.valor;
  const valor = valorLido.centavos;
  return {
    entrada: {
      nomeReferencia: f.nomeReferencia.trim(),
      unidadeId: f.unidadeId || null,
      data: f.data,
      configuracaoId: h.configuracaoId, inicio: h.inicio, fim: h.fim, ajusteMinutos: h.ajusteMinutos,
      pacote: f.pacote,
      convidados, minimoFaturavel: minimo,
      cobranca: f.cobranca === 'VALOR_FECHADO'
        ? { modo: 'VALOR_FECHADO', valorCentavos: valor }
        : { modo: 'POR_CONVIDADO', valorPorConvidadoCentavos: valor },
      adicionais,
      formaPagamento: f.formaPagamento,
      ...(pix.condicao ? { condicaoPix: pix.condicao } : {}),
      ...(f.salaoId ? { salaoId: f.salaoId } : {}),
      validaAte: validade,
      motivoInterno: f.motivoInterno.trim(),
    },
  };
}

/** Link da proposta: <endereço do buffet>/proposta#<link secreto>. Sem endereço do buffet, null. */
export function linkDaProposta(enderecoBuffet: string | null | undefined, segredo: string) {
  return enderecoBuffet ? `${enderecoBuffet}/proposta#${segredo}` : null;
}

/**
 * Comparação com a tabela (só referência; o preço cobrado é o negociado). Descreve SÓ a linha devolvida pelo servidor
 * (tabela, valor, faixa e categoria) e os fatos da festa ao lado dela; não conclui que a tabela "não tem preço" nem que a
 * linha é "a mais próxima", porque a consulta não verificou isso (r1 Astra P2).
 */
export function comparacaoComTabela(ref: ReferenciaTabela | undefined, convidados: number, cobranca: { modo: Cobranca; centavos: number }, nomePacote: string) {
  if (!ref) return [];
  const faixa = ref.convidadosMax === null
    ? `a partir de ${ref.convidadosMin} ${ref.convidadosMin === 1 ? 'convidado' : 'convidados'}`
    : `na faixa de ${ref.convidadosMin} a ${ref.convidadosMax} convidados`;
  const porConvidado = ref.tipoCalculo === 'POR_CONVIDADO';
  const frases = [`Linha de referência da tabela "${ref.tabelaNome}" para o ${nomePacote}: ${brl(ref.valorLinhaCentavos)}${porConvidado ? ' por convidado' : ' pelo pacote'} ${faixa}, categoria de horário ${ref.categoriaLinha}.`];
  const foraDaFaixa = convidados < ref.convidadosMin || (ref.convidadosMax !== null && convidados > ref.convidadosMax);
  if (foraDaFaixa) frases.push(`Esta proposta tem ${convidados} ${convidados === 1 ? 'convidado' : 'convidados'}, fora da faixa desta linha.`);
  if (ref.categoriaLinha !== ref.categoriaHorario) frases.push(`O horário desta festa é da categoria ${ref.categoriaHorario}; a linha de referência é da categoria ${ref.categoriaLinha}.`);
  if (porConvidado && cobranca.modo === 'POR_CONVIDADO' && cobranca.centavos !== ref.valorLinhaCentavos) {
    const dif = cobranca.centavos - ref.valorLinhaCentavos;
    frases.push(`Valor negociado por convidado ${dif > 0 ? 'acima' : 'abaixo'} desta linha em ${brl(Math.abs(dif))}.`);
  }
  return frases;
}

/**
 * Etapa 5 ("Revisar condições" de uma proposta concluída): o que muda entre as condições em vigor (o pedido atual) e a
 * prévia. Só os campos que mudaram, cada um "antes → depois"; lista vazia = nada mudou.
 */
export function diferencaDasCondicoes(antes: ConteudoCongelado, depois: ConteudoCongelado): string[] {
  const linhas: string[] = [];
  const dif = (rotulo: string, a: string, d: string) => { if (a !== d) linhas.push(`${rotulo}: ${a} → ${d}`); };
  const quando = (c: ConteudoCongelado) => `${dataCurta(c.data)} · ${c.inicio}–${c.fim}`;
  dif('Data e horário', quando(antes), quando(depois));
  dif('Salão', antes.salao?.nome ?? 'automático', depois.salao?.nome ?? 'automático');
  dif('Pacote', antes.pacote.nome, depois.pacote.nome);
  dif('Convidados', String(antes.convidados.reais), String(depois.convidados.reais));
  dif('Convidados faturados', String(antes.convidados.faturados), String(depois.convidados.faturados));
  const cobranca = (c: ConteudoCongelado) => `${brl(c.cobranca.centavos)} ${c.cobranca.modo === 'VALOR_FECHADO' ? 'pelo pacote' : 'por convidado'}`;
  dif('Cobrança', cobranca(antes), cobranca(depois));
  // r3 (Astra r2 P3): adicionais pela IDENTIDADE (id do adicional; o código nas versões sem id), com quantidade, preço
  // unitário e total de cada item que mudou. Variações que se compensam no total aparecem item a item.
  type Item = ConteudoCongelado['adicionais'][number];
  const chave = (a: Item) => a.adicionalId ?? `codigo:${a.codigo}`;
  const item = (a: Item) => `${a.quantidade} × ${a.valorUnitarioCentavos == null ? '-' : brl(a.valorUnitarioCentavos)} = ${brl(a.valorTotalCentavos)}`;
  const mapa = (c: ConteudoCongelado) => new Map(c.adicionais.map((a) => [chave(a), a]));
  const [mapaAntes, mapaDepois] = [mapa(antes), mapa(depois)];
  for (const k of new Set([...mapaAntes.keys(), ...mapaDepois.keys()])) {
    const a = mapaAntes.get(k);
    const d = mapaDepois.get(k);
    const nome = (d ?? a)!.nome;
    dif(`Adicional ${nome}`, a ? item(a) : 'não incluído', d ? item(d) : 'retirado');
  }
  const forma = (c: ConteudoCongelado) => `${FORMAS.find((f) => f.valor === c.pagamento.forma)?.rotulo ?? c.pagamento.forma} (desconto de ${c.pagamento.descontoPercentual}%)`;
  dif('Forma de pagamento', forma(antes), forma(depois));
  // r2 (Astra r1 P3): a condição Pix (entrada, parcela e quantidade) vai para o fechamento e o contrato; muda mesmo com o
  // total igual.
  const pix = (c: ConteudoCongelado) => {
    const p = c.pagamento.condicaoPix;
    if (!p || (p.entradaCentavos == null && p.parcelaCentavos == null && p.quantidadeParcelas == null)) return 'sem condição Pix';
    return `entrada ${p.entradaCentavos == null ? '-' : brl(p.entradaCentavos)}, ${p.quantidadeParcelas ?? '-'} × ${p.parcelaCentavos == null ? '-' : brl(p.parcelaCentavos)}`;
  };
  dif('Condição Pix', pix(antes), pix(depois));
  dif('Valor do contrato', brl(antes.composicao.valorContratoCentavos), brl(depois.composicao.valorContratoCentavos));
  return linhas;
}
