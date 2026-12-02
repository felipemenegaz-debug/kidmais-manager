import { formularioCadastro, type CadastroContratual } from '../../../lib/clientes/cadastro-contratual.ts';
/**
 * Formulário do assistente "Integrar ao sistema" — regras puras do lado da tela (sem rede, sem React).
 *
 * O servidor é a autoridade (revalida tudo e devolve o resumo); aqui só se evita enviar o óbvio incompleto e se
 * converte o que o operador digitou. Nada é presumido: situação do contrato e dos pagamentos começam em branco e
 * nenhuma parcela vem marcada como recebida, mesmo quando o documento fala em "à vista", "entrada" ou "30%".
 */
import { recebimentosIntegrais, type LeituraRecebimentos } from '../../../lib/importacao-contrato/recebimentos.ts';
import type { ErroCampo } from '../../../lib/ui/erros-formulario.ts';

/**
 * ID estável de cada controle do assistente (N1/N2): o erro aponta para ele. Parcela usa a chave gerada na criação,
 * nunca o índice, então remover ou incluir parcela não troca o destaque de lugar.
 */
export const ID_INTEGRACAO = {
  situacaoContrato: 'int-situacaoContrato', estabelecimentoId: 'int-estabelecimentoId', salaoId: 'int-salaoId',
  pacoteReferenciaId: 'int-pacoteReferenciaId', data: 'int-data', horarioInicio: 'int-horarioInicio', horarioFim: 'int-horarioFim',
  convidados: 'int-convidados', aniversariante: 'int-aniversariante', valorContratado: 'int-valorContratado',
  situacaoFinanceira: 'int-situacaoFinanceira', parcelas: 'int-parcelas',
} as const;
export const idMotivo = (c: CampoDoc) => `int-motivo-${c}`;
export const idParcela = (chave: string, campo: 'valor' | 'vencimento' | 'recebidaEm' | 'forma') => `int-parcela-${chave}-${campo}`;
export const idCadastro = (campo: keyof CadastroContratual) => `cadastro-${campo}`;
/** Campos da etapa "Festa e agenda": o erro neles abre essa etapa antes do foco. */
export const etapaDoCampo = (campo: string): 'festa' | 'pagamentos' =>
  /^(cadastro-|int-(situacaoContrato|estabelecimentoId|salaoId|pacoteReferenciaId|data|horario|convidados|aniversariante|motivo-(data|horario|convidados)))/.test(campo) ? 'festa' : 'pagamentos';

export const FORMAS_ROTULO = {
  PIX: 'Pix', CARTAO_CREDITO: 'Cartão de crédito', CARTAO_DEBITO: 'Cartão de débito', BOLETO: 'Boleto',
  DINHEIRO: 'Dinheiro', TRANSFERENCIA: 'Transferência', OUTRO: 'Outro',
} as const;
export type Forma = keyof typeof FORMAS_ROTULO;

export const SITUACAO_CONTRATO_ROTULO = {
  VIGENTE: 'Vigente — assinado e em vigor',
  CANCELADO: 'Cancelado',
  NAO_COMPROVADA: 'Não consigo confirmar',
} as const;
export const SITUACAO_FINANCEIRA_ROTULO = {
  NAO_PAGO: 'Nada foi pago ainda',
  PARCIALMENTE_PAGO: 'Parte foi paga',
  PAGO: 'Foi pago integralmente',
  NAO_CONFERIDO: 'Ainda não conferi os pagamentos',
} as const;

export type CampoDoc = 'data' | 'horarioInicio' | 'horarioFim' | 'convidados' | 'valorContratado';
/** `aposFestaConfirmada`: exceção histórica — o operador confirma que a parcela vence depois da festa conforme o contrato. */
export type ParcelaForm = { chave: string; valor: string; vencimento: string; recebida: boolean; recebidaEm: string; forma: Forma | ''; aposFestaConfirmada: boolean };
export type FormIntegracao = {
  cadastro: CadastroContratual;
  aniversariante: string;
  /** Cadastro escolhido na revisão quando o cliente tem mais de um aniversariante com nome equivalente. */
  aniversarianteId: string;
  formaPagamento: "" | "PIX_AVISTA" | "PIX_PARCELADO" | "CARTAO_CIELO";
  situacaoContrato: keyof typeof SITUACAO_CONTRATO_ROTULO | '';
  estabelecimentoId: string;
  /** S-E restante (importação V3): salão escolhido, só quando a unidade usa salão e a festa é futura. */
  salaoId: string;
  pacoteReferenciaId: string;
  data: string; horarioInicio: string; horarioFim: string; convidados: string;
  valorContratado: string;
  motivos: Partial<Record<CampoDoc, string>>;
  situacaoFinanceira: keyof typeof SITUACAO_FINANCEIRA_ROTULO | '';
  parcelas: ParcelaForm[];
  outroContratoConfirmado: boolean;
  /** Motivo da decisão "É outro contrato" (auditado; exigido quando há contratação parecida). */
  motivoOutroContrato: string;
  conferenciaDeclarada: boolean;
};

export type Sugestao = {
  recebimentosDocumento?: LeituraRecebimentos;
  evento: { data: string | null; horarioInicio: string | null; horarioFim: string | null; convidados: number | null };
  valorContratadoCentavos: number | null;
  condicaoDocumento: string | null;
  parcelasPrevistas: Array<{ valorCentavos: number; vencimento: string | null }>;
};

/** "8.500,00", "R$ 8.500", "8500,5" → centavos. Ponto como decimal ("8500.00") é ambíguo e é recusado. */
export function centavosDeTexto(texto: string): number | null {
  const t = texto.replace(/^\s*r\$\s*/i, '').replace(/\s/g, '');
  if (!t) return null;
  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$/.test(t) && !/^\d+(,\d{1,2})?$/.test(t)) return null;
  const [inteiro, frac = ''] = t.split(',');
  const c = Number(inteiro.replace(/\./g, '')) * 100 + Number(frac.padEnd(2, '0'));
  return Number.isSafeInteger(c) && c > 0 ? c : null;
}

export const textoDeCentavos = (c: number) => `${Math.floor(c / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${String(c % 100).padStart(2, '0')}`;
export const reais = (c: number) => `R$ ${textoDeCentavos(c)}`;
export const dataBr = (iso: string) => /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso;

let seq = 0;
export const novaParcela = (p: Partial<ParcelaForm> = {}): ParcelaForm => ({ chave: `p${++seq}`, valor: '', vencimento: '', recebida: false, recebidaEm: '', forma: '', aposFestaConfirmada: false, ...p });

/**
 * U2r passo 5 (19.3): valor LOCAL da unidade principal no formulário (não vazio, não uuid). No regime a unidade tem três
 * estados: vazio = ainda não escolheu; PRINCIPAL = a principal (escopo nulo); uuid = a secundária. Nunca vai ao payload:
 * `decisoesDoForm` o traduz para `estabelecimentoId: null`.
 */
export const PRINCIPAL = '__principal__';

/** Unidades que o operador pode escolher: no regime, a principal primeiro e depois as secundárias; fora dele, a lista. */
export function opcoesDeUnidade(o: { estabelecimentos: Array<{ id: string; nome: string }>; emRegime?: true; principalNome?: string }): Array<{ id: string; nome: string }> {
  return o.emRegime ? [{ id: PRINCIPAL, nome: o.principalNome ?? '' }, ...o.estabelecimentos] : o.estabelecimentos;
}

export function formInicial(o: { sugestao: Sugestao; estabelecimentos: Array<{ id: string }>; emRegime?: true; hoje?: string; cliente?: { cadastro?: CadastroContratual } | null; documento?: { aniversariante: string | null } }): FormIntegracao {
  const s = o.sugestao;
  const recebidos = o.hoje && s.recebimentosDocumento ? recebimentosIntegrais(s.recebimentosDocumento, s.valorContratadoCentavos, o.hoje) : null;
  return {
    cadastro: formularioCadastro(o.cliente?.cadastro),
    aniversariante: o.documento?.aniversariante ?? '',
    aniversarianteId: '',
    formaPagamento: '',
    situacaoContrato: '',
    // No regime nada é pré-selecionado (a escolha é explícita, mesmo com a principal como única opção).
    estabelecimentoId: !o.emRegime && o.estabelecimentos.length === 1 ? o.estabelecimentos[0].id : '',
    salaoId: '',
    pacoteReferenciaId: '',
    data: s.evento.data ?? '', horarioInicio: s.evento.horarioInicio ?? '', horarioFim: s.evento.horarioFim ?? '',
    convidados: s.evento.convidados != null ? String(s.evento.convidados) : '',
    valorContratado: s.valorContratadoCentavos != null ? textoDeCentavos(s.valorContratadoCentavos) : '',
    motivos: {},
    situacaoFinanceira: recebidos ? 'PAGO' : '',
    // Data do recebimento como complemento operacional quando não há vencimento identificado.
    // A revisão final continua obrigatória; o catálogo e a condição à vista não provam pagamento.
    parcelas: recebidos ? recebidos.map(r => novaParcela({ valor: textoDeCentavos(r.valorCentavos), vencimento: r.data, recebida: true, recebidaEm: r.data, forma: r.forma }))
      : s.parcelasPrevistas.map((p) => novaParcela({ valor: textoDeCentavos(p.valorCentavos), vencimento: p.vencimento ?? '' })),
    outroContratoConfirmado: false,
    motivoOutroContrato: '',
    conferenciaDeclarada: false,
  };
}

/** Campos que diferem do que foi lido no documento: exigem motivo (correção de leitura). Ausente no documento = complemento. */
export function camposCorrigidos(f: FormIntegracao, s: Sugestao): CampoDoc[] {
  const doc: Record<CampoDoc, string | null> = {
    data: s.evento.data, horarioInicio: s.evento.horarioInicio, horarioFim: s.evento.horarioFim,
    convidados: s.evento.convidados != null ? String(s.evento.convidados) : null,
    valorContratado: s.valorContratadoCentavos != null ? String(s.valorContratadoCentavos) : null,
  };
  const atual: Record<CampoDoc, string | null> = {
    data: f.data, horarioInicio: f.horarioInicio, horarioFim: f.horarioFim, convidados: f.convidados.trim() || null,
    valorContratado: centavosDeTexto(f.valorContratado)?.toString() ?? null,
  };
  return (Object.keys(doc) as CampoDoc[]).filter((k) => doc[k] !== null && atual[k] !== null && doc[k] !== atual[k]);
}

export type EscopoSaloes = { estabelecimentoId: string | null; porSalao: boolean; saloes: Array<{ id: string; nome: string; ordem: number }> };

/**
 * Escopo (unidade ou "sem unidade") escolhido no formulário. No regime: vazio não seleciona escopo nenhum e o
 * sentinela da principal é o escopo nulo. Fora do regime o vazio continua resolvendo para o escopo nulo.
 */
export function escopoDoForm(f: Pick<FormIntegracao, 'estabelecimentoId'>, saloes: EscopoSaloes[] | undefined, emRegime = false) {
  if (emRegime && !f.estabelecimentoId) return null;
  const alvo = f.estabelecimentoId === PRINCIPAL ? null : f.estabelecimentoId || null;
  return (saloes ?? []).find((e) => e.estabelecimentoId === alvo) ?? null;
}

/** Caso V3 na tela: a unidade usa salão e a festa ocupa a agenda (data de hoje em diante). O servidor decide de novo. */
export function pedeSalao(f: Pick<FormIntegracao, 'estabelecimentoId' | 'data'>, saloes: EscopoSaloes[] | undefined, hoje: string, emRegime = false) {
  return !!escopoDoForm(f, saloes, emRegime)?.porSalao && /^\d{4}-\d{2}-\d{2}$/.test(f.data) && f.data >= hoje;
}

/**
 * Ao mudar o formulário: outra unidade zera o salão (ele pertence a uma unidade); fora do caso V3 o salão fica vazio
 * (o servidor recusa salão onde a agenda não usa salão). Nada é escolhido automaticamente (D1).
 */
export function ajustarSalao(anterior: FormIntegracao, novo: FormIntegracao, saloes: EscopoSaloes[] | undefined, hoje: string, emRegime = false): FormIntegracao {
  if (!novo.salaoId) return novo;
  if (novo.estabelecimentoId !== anterior.estabelecimentoId || !pedeSalao(novo, saloes, hoje, emRegime)) return { ...novo, salaoId: '' };
  return novo;
}

export function errosFesta(f: FormIntegracao, s: Sugestao, unidades: number, exigeSalao = false): string[] {
  return [...new Set(errosFestaPorCampo(f, s, unidades, exigeSalao).map((e) => e.mensagem))];
}

/** Erros da etapa "Festa e agenda", cada um ligado ao controle, na ordem visual da tela. */
export function errosFestaPorCampo(f: FormIntegracao, s: Sugestao, unidades: number, exigeSalao = false): ErroCampo[] {
  const e: ErroCampo[] = [];
  const add = (campo: string, mensagem: string) => e.push({ campo, mensagem });
  if (!f.situacaoContrato) add(ID_INTEGRACAO.situacaoContrato, 'Informe a situação do contrato.');
  if (unidades > 0 && !f.estabelecimentoId) add(ID_INTEGRACAO.estabelecimentoId, 'Escolha a unidade.');
  if (exigeSalao && !f.salaoId) add(ID_INTEGRACAO.salaoId, 'Escolha o salão da festa.');
  if (!f.pacoteReferenciaId) add(ID_INTEGRACAO.pacoteReferenciaId, 'Escolha o pacote do sistema usado como referência.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.data)) add(ID_INTEGRACAO.data, 'Informe a data da festa.');
  const horaInicio = /^\d{2}:\d{2}$/.test(f.horarioInicio), horaFim = /^\d{2}:\d{2}$/.test(f.horarioFim);
  if (!horaInicio || !horaFim) {
    if (!horaInicio) add(ID_INTEGRACAO.horarioInicio, 'Informe início e término.');
    if (!horaFim) add(ID_INTEGRACAO.horarioFim, 'Informe início e término.');
  } else if (f.horarioFim <= f.horarioInicio) add(ID_INTEGRACAO.horarioFim, 'O término deve ser depois do início.');
  if (!/^\d{1,4}$/.test(f.convidados.trim()) || Number(f.convidados) < 1) add(ID_INTEGRACAO.convidados, 'Informe o número de convidados.');
  for (const c of camposCorrigidos(f, s).filter((c) => c !== 'valorContratado')) {
    if ((f.motivos[c]?.trim().length ?? 0) < 5) add(idMotivo(c), 'Explique cada valor diferente do documento (correção de leitura).');
  }
  return e;
}

export function errosPagamentos(f: FormIntegracao, s: Sugestao, hoje: string): string[] {
  return errosPagamentosPorCampo(f, s, hoje).map((e) => e.mensagem);
}

/** Erros da etapa "Pagamentos", cada um ligado ao controle (parcela pela chave estável). */
export function errosPagamentosPorCampo(f: FormIntegracao, s: Sugestao, hoje: string): ErroCampo[] {
  const e: ErroCampo[] = [];
  const add = (campo: string, mensagem: string) => e.push({ campo, mensagem });
  const total = centavosDeTexto(f.valorContratado);
  if (!total) add(ID_INTEGRACAO.valorContratado, 'Informe o valor contratado (ex.: 8.500,00).');
  if (camposCorrigidos(f, s).includes('valorContratado') && (f.motivos.valorContratado?.trim().length ?? 0) < 5) add(idMotivo('valorContratado'), 'Explique a diferença do valor contratado em relação ao documento.');
  if (!f.situacaoFinanceira) add(ID_INTEGRACAO.situacaoFinanceira, 'Informe a situação dos pagamentos.');
  if (f.situacaoFinanceira && f.situacaoFinanceira !== 'NAO_CONFERIDO') {
    if (!f.parcelas.length) add(ID_INTEGRACAO.parcelas, 'Inclua ao menos uma parcela.');
    let soma = 0;
    f.parcelas.forEach((p, i) => {
      const v = centavosDeTexto(p.valor);
      if (!v) add(idParcela(p.chave, 'valor'), `Parcela ${i + 1}: valor inválido.`); else soma += v;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(p.vencimento)) add(idParcela(p.chave, 'vencimento'), `Parcela ${i + 1}: informe o vencimento.`);
      if (p.recebida) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(p.recebidaEm)) add(idParcela(p.chave, 'recebidaEm'), `Parcela ${i + 1}: informe a data em que foi recebida.`);
        else if (p.recebidaEm > hoje) add(idParcela(p.chave, 'recebidaEm'), `Parcela ${i + 1}: a data de recebimento não pode ser futura.`);
        if (!p.forma) add(idParcela(p.chave, 'forma'), `Parcela ${i + 1}: informe a forma de pagamento.`);
      }
    });
    // Soma divergente: o destaque vai para o valor da primeira parcela (é onde a correção começa).
    if (total && soma && soma !== total) add(f.parcelas[0] ? idParcela(f.parcelas[0].chave, 'valor') : ID_INTEGRACAO.parcelas, `As parcelas somam ${reais(soma)}; o contratado é ${reais(total)}.`);
  }
  return e;
}

/** Saldo e situação que as parcelas marcadas indicam (o servidor confere de novo, em centavos). */
export function conferenciaParcelas(f: FormIntegracao) {
  const total = centavosDeTexto(f.valorContratado) ?? 0;
  let recebido = 0, soma = 0;
  for (const p of f.parcelas) { const v = centavosDeTexto(p.valor) ?? 0; soma += v; if (p.recebida) recebido += v; }
  const indicada = recebido === 0 ? 'NAO_PAGO' : recebido >= total ? 'PAGO' : 'PARCIALMENTE_PAGO';
  return { total, soma, recebido, saldo: Math.max(total - recebido, 0), indicada: indicada as 'NAO_PAGO' | 'PARCIALMENTE_PAGO' | 'PAGO' };
}

function financeiroDoForm(f: FormIntegracao) {
  if (f.situacaoFinanceira === 'NAO_CONFERIDO') return { situacao: 'NAO_CONFERIDO' as const };
  return {
    situacao: f.situacaoFinanceira as 'NAO_PAGO' | 'PARCIALMENTE_PAGO' | 'PAGO',
    parcelas: f.parcelas.map((p) => ({
      valorCentavos: centavosDeTexto(p.valor) ?? 0,
      vencimento: p.vencimento,
      recebimento: p.recebida ? { data: p.recebidaEm, forma: p.forma as Forma } : null,
      // Só vale para parcela que vence depois da festa; nunca muda o vencimento.
      ...(p.aposFestaConfirmada && !!f.data && p.vencimento > f.data ? { aposFestaConfirmada: true } : {}),
    })),
  };
}

/** Payload exato de `decisoes` (o servidor recusa campo extra). Empresa e usuário nunca vão no corpo. */
export function decisoesDoForm(f: FormIntegracao, s: Sugestao) {
  const corrigidos = new Set(camposCorrigidos(f, s));
  const motivos = Object.fromEntries(Object.entries(f.motivos).filter(([k, v]) => corrigidos.has(k as CampoDoc) && v?.trim()).map(([k, v]) => [k, v!.trim()]));
  // O telefone fixo não é exibido nem enviado: assim o valor já gravado no CRM nunca é sobrescrito por um valor
  // desatualizado da tela. O servidor valida o cadastro mesclado com o CRM (o telefone de lá conta como contato).
  const { telefone: _telefoneOculto, ...cadastro } = f.cadastro;
  void _telefoneOculto;
  return {
    cadastro,
    aniversariante: f.aniversariante,
    // Ausente sem escolha: o payload e o hash continuam os de antes.
    ...(f.aniversarianteId ? { aniversarianteId: f.aniversarianteId } : {}),
    formaPagamento: f.formaPagamento || null,
    situacaoContrato: f.situacaoContrato,
    // U2r passo 5: o sentinela da principal vira null (a principal na API é o campo presente com null).
    estabelecimentoId: f.estabelecimentoId === PRINCIPAL ? null : f.estabelecimentoId || null,
    // Ausente (e não nulo) sem salão: o payload e o hash do caso V1 continuam os de antes.
    ...(f.salaoId ? { salaoId: f.salaoId } : {}),
    pacoteReferenciaId: f.pacoteReferenciaId || null,
    evento: { data: f.data, horarioInicio: f.horarioInicio, horarioFim: f.horarioFim, convidados: Number(f.convidados) },
    valorContratadoCentavos: centavosDeTexto(f.valorContratado) ?? 0,
    motivos,
    financeiro: financeiroDoForm(f),
    outroContratoConfirmado: f.outroContratoConfirmado,
    motivoOutroContrato: f.outroContratoConfirmado ? f.motivoOutroContrato.trim() : '',
    conferenciaDeclarada: f.conferenciaDeclarada,
  };
}

export const financeiroDoFormulario = financeiroDoForm;
