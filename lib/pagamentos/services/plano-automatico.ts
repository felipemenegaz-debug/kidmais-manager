import type { CondicaoPix } from '../../comercial/condicao-pagamento.ts';
import { distribuirCentavos } from './alteracao-financeira-core.ts';
import { validarCondicaoContratual } from './condicao-contratual.ts';
import { validarPlanoPagamento } from './financeiro-core.ts';
import type { PlanoPagamentoInput } from './models';
import { sugerirParcelamentoPix } from './sugestao-pix.ts';

/**
 * Plano financeiro automático (decisões do dono D-FA-1..4, 07/12/2026). Função PURA: não lê banco nem relógio; a data de
 * referência vem de quem chama (na assinatura, a data civil da assinatura em Brasília; na rotina do legado, o dia da
 * execução). Devolve um plano explícito já aceito por validarPlanoPagamento e pela condição contratual, ou uma recusa
 * com motivo (o contrato fica com o botão manual "Criar plano financeiro", como antes).
 *
 * - D-FA-1 PIX à vista: 1 parcela, vencimento = referência + 3 dias, limitado à data da festa.
 * - D-FA-2 PIX parcelado: com condição `aprovada` preenchida, a regra da tela (sugerirParcelamentoPix) com essa condição;
 *   contraproposta (a aprovada não cabe) = recusa. Sem aprovada: parcelas mensais iguais (diferença de no máximo 1
 *   centavo), a primeira na própria referência e a última até a festa; menos de duas datas = recusa.
 * - D-FA-3 Cartão: 1 parcela à vista, mesmo vencimento da D-FA-1.
 */
export type EntradaPlanoAutomatico = {
  forma: unknown;
  aprovada?: CondicaoPix | null;
  totalCentavos: number;
  dataReferencia: string;
  dataFesta: string;
};

export type RegraPlanoAutomatico = 'D-FA-1' | 'D-FA-2-APROVADA' | 'D-FA-2-MENSAL' | 'D-FA-3';
export type MotivoRecusaPlanoAutomatico =
  | 'FORMA_SEM_REGRA'
  | 'VALOR_INVALIDO'
  | 'DATA_INVALIDA'
  | 'FESTA_ANTES_DA_REFERENCIA'
  | 'CONDICAO_APROVADA_INVIAVEL'
  | 'PARCELAMENTO_INVIAVEL'
  | 'PLANO_INVALIDO';

export type ResultadoPlanoAutomatico =
  | { ok: true; regra: RegraPlanoAutomatico; plano: PlanoPagamentoInput }
  | { ok: false; motivo: MotivoRecusaPlanoAutomatico; mensagem: string };

export const DIAS_VENCIMENTO_AVISTA = 3;
const LIMITE_PARCELAS = 60;
const LIMITE_CENTAVOS = 999999999999;

function dataCivilValida(valor: string) {
  if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor) || valor.startsWith('0000')) return false;
  const d = new Date(`${valor}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === valor;
}

export function somarDiasCivis(data: string, dias: number) {
  const d = new Date(`${data}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** Mesmo cálculo de mês da sugestão PIX: parte sempre do dia original (31/jan → 28/fev → 31/mar), sem deriva. */
export function somarMesesCivis(data: string, meses: number) {
  const referencia = new Date(`${data}T00:00:00Z`);
  const d = new Date(referencia);
  d.setUTCFullYear(referencia.getUTCFullYear(), referencia.getUTCMonth() + meses + 1, 0);
  d.setUTCDate(Math.min(referencia.getUTCDate(), d.getUTCDate()));
  return d.toISOString().slice(0, 10);
}

const recusa = (motivo: MotivoRecusaPlanoAutomatico, mensagem: string): ResultadoPlanoAutomatico => ({ ok: false, motivo, mensagem });
const reais = (centavos: number) => centavos / 100;

function aprovadaPreenchida(aprovada: CondicaoPix | null | undefined): aprovada is CondicaoPix {
  return !!aprovada && (aprovada.entradaCentavos != null || aprovada.parcelaCentavos != null || aprovada.quantidadeParcelas != null);
}

function planoMensal(totalCentavos: number, dataReferencia: string, dataFesta: string): ResultadoPlanoAutomatico {
  const limite = Math.min(LIMITE_PARCELAS, totalCentavos);
  const datas: string[] = [];
  for (let mes = 0; mes < limite; mes++) {
    const data = somarMesesCivis(dataReferencia, mes);
    if (data > dataFesta) break;
    datas.push(data);
  }
  if (datas.length < 2) {
    return recusa('PARCELAMENTO_INVIAVEL', 'Não cabem duas parcelas mensais entre a assinatura e a festa; crie o plano manualmente.');
  }
  const valores = distribuirCentavos(BigInt(totalCentavos), datas.length).map(Number);
  return {
    ok: true,
    regra: 'D-FA-2-MENSAL',
    plano: {
      meioPagamento: 'PIX', modalidade: 'PARCELADO',
      parcelas: datas.map((vencimento, i) => ({ valor: reais(valores[i]), vencimento, confirmaReserva: i === 0 })),
    },
  };
}

function planoAprovado(totalCentavos: number, aprovada: CondicaoPix, dataReferencia: string, dataFesta: string): ResultadoPlanoAutomatico {
  const sugestao = sugerirParcelamentoPix(reais(totalCentavos), dataFesta, dataReferencia, {
    entrada: aprovada.entradaCentavos == null ? null : reais(aprovada.entradaCentavos),
    valorParcela: aprovada.parcelaCentavos == null ? null : reais(aprovada.parcelaCentavos),
    quantidadeParcelas: aprovada.quantidadeParcelas,
  });
  if (sugestao.contraproposta) {
    return recusa('CONDICAO_APROVADA_INVIAVEL', sugestao.motivo ?? 'A condição aprovada não cabe no calendário até a festa.');
  }
  return { ok: true, regra: 'D-FA-2-APROVADA', plano: sugestao.plano };
}

export function derivarPlanoAutomatico(entrada: EntradaPlanoAutomatico): ResultadoPlanoAutomatico {
  const { forma, totalCentavos, dataReferencia, dataFesta } = entrada;
  if (forma !== 'PIX_AVISTA' && forma !== 'PIX_PARCELADO' && forma !== 'CARTAO_CIELO') {
    return recusa('FORMA_SEM_REGRA', 'A forma de pagamento do contrato não tem regra de plano automático.');
  }
  if (!Number.isSafeInteger(totalCentavos) || totalCentavos < 1 || totalCentavos > LIMITE_CENTAVOS) {
    return recusa('VALOR_INVALIDO', 'O valor do contrato não é válido para um plano financeiro.');
  }
  if (!dataCivilValida(dataReferencia) || !dataCivilValida(dataFesta)) {
    return recusa('DATA_INVALIDA', 'Data de referência ou da festa inválida.');
  }
  if (dataFesta < dataReferencia) {
    return recusa('FESTA_ANTES_DA_REFERENCIA', 'A festa é anterior à data de referência; crie o plano manualmente.');
  }

  let resultado: ResultadoPlanoAutomatico;
  try {
    if (forma === 'PIX_PARCELADO') {
      resultado = aprovadaPreenchida(entrada.aprovada)
        ? planoAprovado(totalCentavos, entrada.aprovada, dataReferencia, dataFesta)
        : planoMensal(totalCentavos, dataReferencia, dataFesta);
    } else {
      const limite = somarDiasCivis(dataReferencia, DIAS_VENCIMENTO_AVISTA);
      const vencimento = limite < dataFesta ? limite : dataFesta;
      resultado = {
        ok: true,
        regra: forma === 'PIX_AVISTA' ? 'D-FA-1' : 'D-FA-3',
        plano: {
          meioPagamento: forma === 'PIX_AVISTA' ? 'PIX' : 'CARTAO', modalidade: 'AVISTA',
          parcelas: [{ valor: reais(totalCentavos), vencimento, confirmaReserva: true }],
        },
      };
    }
    if (!resultado.ok) return resultado;
    // As mesmas guardas da criação: o plano automático nunca é mais permissivo do que o manual.
    validarCondicaoContratual(forma, resultado.plano.meioPagamento, resultado.plano.modalidade);
    validarPlanoPagamento(reais(totalCentavos), resultado.plano, dataFesta);
    return resultado;
  } catch (erro) {
    const mensagem = erro instanceof Error ? erro.message : 'Plano inválido.';
    return recusa(forma === 'PIX_PARCELADO' && aprovadaPreenchida(entrada.aprovada) ? 'CONDICAO_APROVADA_INVIAVEL' : 'PLANO_INVALIDO', mensagem);
  }
}
