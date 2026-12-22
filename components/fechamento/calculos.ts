import {
  PACOTES,
  PRECOS_TRADICIONAIS_NOBRE,
  PRECOS_TRADICIONAIS_PADRAO,
} from "./data.ts";
import type { FormaPagamento, PacoteId } from "./types.ts";
import { calcularCondicaoComercial, type PartesDaTabela } from "../../lib/comercial/condicao-pagamento.ts";
import { formaSomaDia, REGRAS_LEGADAS, type RegrasPagamento } from "../../lib/comercial/regras-pagamento.ts";

export function moedaParaNumero(valor: string): number {
  const limpo = valor.replace(/\D/g, "");
  return Number(limpo || 0) / 100;
}

export function numeroParaMoeda(valor: number): string {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(valor);
}

export function formatarMoedaDigitada(valor: string): string {
  return numeroParaMoeda(moedaParaNumero(valor));
}

/**
 * Sem regras informadas: legado (PIX à vista 10%, parcelado 3%). Endereço de outra empresa: regras dela. Cartão só tem
 * desconto durante promoção (`cartaoPercentual`, migration 153); fora dela, 0 como sempre.
 */
export function descontoPagamento(forma: FormaPagamento | "", regras: RegrasPagamento = REGRAS_LEGADAS): number {
  if (forma === "pix_avista") return regras.pixAvistaPercentual / 100;
  if (forma === "pix_parcelado") return regras.pixParceladoPercentual / 100;
  if (forma === "cartao_cielo") return (regras.cartaoPercentual ?? 0) / 100;
  return 0;
}

/** Subtítulo do card do cartão: o rótulo da empresa e, na promoção, o desconto. */
export function rotuloCartao(regras: RegrasPagamento): string {
  const pct = regras.cartaoPercentual ?? 0;
  return pct > 0 ? `${regras.cartaoRotulo} · ${pct}% de desconto` : regras.cartaoRotulo;
}

/** O desconto da forma soma com o do dia da semana e o da promoção (opção do buffet, 177)? */
export function pagamentoSomaDia(forma: FormaPagamento | "", regras: RegrasPagamento): boolean {
  return forma === "pix_avista" && formaSomaDia(regras, "PIX_AVISTA");
}

/** A conta de tabela da cotação (pacote cheio, desconto do dia e da promoção, adicionais), como o fechamento grava. */
export function partesDaCotacao(cotacao: { valor: number; desconto: { valor: number } } | null | undefined, adicionais: number): PartesDaTabela | null {
  return cotacao ? {
    valorPacoteBase: Math.round((cotacao.valor + cotacao.desconto.valor) * 100) / 100,
    valorDescontoPacote: cotacao.desconto.valor,
    valorAdicionais: Math.round(adicionais * 100) / 100,
  } : null;
}

/** `partes`: a conta de tabela da cotação; sem ela, ou com a opção desligada, o desconto incide sobre `valorAprovado`. */
export function calcularTotalPagamento(
  valorAprovado: number,
  forma: FormaPagamento | "",
  regras: RegrasPagamento = REGRAS_LEGADAS,
  partes: PartesDaTabela | null = null,
) {
  const desconto = descontoPagamento(forma, regras);
  const valores = calcularCondicaoComercial(valorAprovado,
    forma === "pix_avista" ? "PIX_AVISTA" : forma === "pix_parcelado" ? "PIX_PARCELADO" : "CARTAO_CIELO", Math.round(desconto * 100),
    pagamentoSomaDia(forma, regras) ? partes : null);
  return {
    desconto,
    /** O valor cheio sobre o qual o percentual incidiu, só quando somou. */
    baseDesconto: valores.baseDescontoFormaPagamento ?? null,
    valorDesconto: valores.valorDescontoFormaPagamento,
    total: valores.valorFinalContrato,
  };
}

export function intervaloHorario(
  base: "almoco" | "noite" | "",
  ajuste: "-30" | "0" | "30"
) {
  if (!base) return null;

  const inicioBase = base === "almoco" ? 11 * 60 : 17 * 60;
  const ajusteMin = Number(ajuste);
  const inicio = inicioBase + ajusteMin;
  const fim = inicio + 4 * 60;

  const fmt = (minutos: number) => {
    const h = Math.floor(minutos / 60);
    const m = minutos % 60;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  };

  return { inicio: fmt(inicio), fim: fmt(fim) };
}

export function horarioExibicao(
  base: "almoco" | "noite" | "",
  ajuste: "-30" | "0" | "30"
) {
  const intervalo = intervaloHorario(base, ajuste);
  if (!intervalo) return "";
  return `${intervalo.inicio} às ${intervalo.fim}`;
}

export function proximaFaixaTradicional(convidados: number) {
  const faixas = [50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150];
  return faixas.find((faixa) => convidados <= faixa) ?? 150;
}

export type CategoriaHorarioReferencia = "PADRAO" | "NOBRE";

export function categoriaHorarioReferencia(
  dataFesta?: string,
  horarioBase?: "almoco" | "noite" | "",
): CategoriaHorarioReferencia {
  if (!dataFesta || !horarioBase) return "PADRAO";

  const partes = dataFesta.split("-").map(Number);
  if (partes.length !== 3 || partes.some((parte) => !Number.isFinite(parte))) {
    return "PADRAO";
  }

  const [ano, mes, dia] = partes;
  const diaSemana = new Date(Date.UTC(ano, mes - 1, dia)).getUTCDay();

  // Mesma regra da migration 006:
  // NOBRE = sábado TURNO_2 ou domingo TURNO_1.
  if (diaSemana === 6 && horarioBase === "noite") return "NOBRE";
  if (diaSemana === 0 && horarioBase === "almoco") return "NOBRE";
  return "PADRAO";
}

export function precoReferenciaPacote(
  pacoteId: PacoteId | "",
  convidados: number,
  dataFesta?: string,
  horarioBase?: "almoco" | "noite" | "",
): number | null {
  if (!pacoteId || convidados < 1) return null;

  const pacote = PACOTES.find((item) => item.id === pacoteId);
  if (!pacote) return null;

  if (pacoteId === "pocket") {
    return Math.max(convidados, 20) * 190;
  }

  if (pacoteId === "mini") {
    return Math.max(convidados, 30) * 170;
  }

  if (pacoteId === "compacta") {
    return convidados === 40 ? 6490 : null;
  }

  if (pacoteId === "pizza_party_scienza") {
    return null;
  }

  if (
    pacoteId === "essencial" ||
    pacoteId === "completa" ||
    pacoteId === "premium"
  ) {
    const faixa = proximaFaixaTradicional(convidados);
    const categoria = categoriaHorarioReferencia(dataFesta, horarioBase);
    const matriz =
      categoria === "NOBRE"
        ? PRECOS_TRADICIONAIS_NOBRE
        : PRECOS_TRADICIONAIS_PADRAO;
    // `PacoteId` aceita o código de outras empresas; aqui o id já foi conferido entre os três tradicionais.
    return matriz[faixa][pacoteId as "essencial" | "completa" | "premium"];
  }

  return pacote.precoInicial;
}
