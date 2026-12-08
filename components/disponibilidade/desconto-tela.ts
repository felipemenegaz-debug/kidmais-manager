/**
 * Desconto por dia da semana na agenda pública (/disponibilidade e /b/<código>/disponibilidade), 23/11/2026.
 *
 * Módulo PURO (sem React): o calendário volta a mostrar o selo "-15%", a faixa "Economize…" e o aviso no painel, como o
 * calendário do assistente fazia antes do fluxo "convidados primeiro". Usa só `comercial.descontosEmpresa`, as mesmas
 * regras que a cotação do servidor cobra; sem o campo (agenda sem empresa no escopo), não mostra desconto nenhum.
 *
 * Nesta tela o pacote ainda não foi escolhido. Por isso o dia olha todos os pacotes nos períodos livres:
 *   - mesmo percentual em todos → "-15%";
 *   - percentuais diferentes (ou algum pacote/período sem desconto) → "até 15%".
 * O valor de cada pacote só aparece na escolha do pacote, pela cotação.
 *
 * Fase 2 (154, 07/12/2026): a promoção de pacote da empresa (`comercial.promocoes`) soma ao desconto do dia, como a cotação
 * (teto de 50%; duas valendo = só a maior). Vale para todos os pacotes, então entra igual em todos os períodos livres.
 */
import { avisoEconomize, regraDoDia, textoPercentual, type DescontosEmpresaPublicos } from "../../lib/comercial/descontos-dia.ts";
import type { DisponibilidadeDataPublica } from "../../lib/disponibilidade/services/models.ts";
import { descricaoPromocao, promocaoDoDia, somarDescontos, type PromocaoPacotePublica, type PromocoesPublicas } from "../../lib/comercial/promocoes-pacote.ts";

export type DescontoDoDia = {
  /** Maior percentual do dia, em pontos (15 = 15%). */
  pontos: number;
  /** true quando nem todo pacote/período livre tem esse percentual. */
  ate: boolean;
  /** Texto do selo no calendário: "-15%" ou "até 15%". */
  selo: string;
  /** Título do aviso no painel. */
  titulo: string;
  /** Título da regra (ex.: "15% de desconto de segunda a quinta"); null quando há mais de um. */
  regra: string | null;
  /** Promoção somada nesta data (154); null = nenhuma. */
  promocao: PromocaoPacotePublica | null;
  /** Uma linha por origem para o painel: "15% de segunda a quinta", "Natal Kids: 10% para festas de 01/12 a 31/12". */
  origens: string[];
};

/** Desconto da data nos períodos que o cliente pode escolher (livres e sem bloqueio comercial). */
export function descontoDoDia(regras: DescontosEmpresaPublicos | null | undefined, dia: DisponibilidadeDataPublica | undefined,
  promocoes?: PromocoesPublicas | null): DescontoDoDia | null {
  if (!dia || (!regras && !promocoes)) return null;
  const livres = dia.periodos.filter((p) => p.status === "DISPONIVEL" && !p.motivoComercial);
  const promocao = promocoes ? promocaoDoDia(promocoes.lista, dia.data, promocoes.hoje) : null;
  // Sem regra de dia mas com promoção: uma lista vazia, para a promoção valer sozinha em cada período livre.
  const listas = regras && Object.keys(regras).length ? Object.values(regras) : promocao ? [[]] : [];
  if (!livres.length || !listas.length) return null;

  const achados: { pontos: number; titulo: string | null }[] = [];
  for (const lista of listas) {
    for (const periodo of livres) {
      const regra = regraDoDia(lista, dia.data, periodo.configuracaoId);
      const doDia = regra ? Math.max(0, Math.min(100, regra.percentual)) : 0;
      const pontos = promocao ? somarDescontos(doDia, promocao.percentual) : doDia;
      achados.push({ pontos, titulo: doDia > 0 ? regra?.titulo ?? null : null });
    }
  }

  const maximo = Math.max(...achados.map((a) => a.pontos));
  if (!(maximo > 0)) return null;
  const ate = achados.some((a) => a.pontos !== maximo);
  const pct = textoPercentual(maximo);
  const titulos = [...new Set(achados.filter((a) => a.pontos === maximo).map((a) => a.titulo).filter((t): t is string => !!t))];
  return {
    pontos: maximo,
    ate,
    selo: ate ? `até ${pct}%` : `-${pct}%`,
    titulo: ate ? `Até ${pct}% de desconto no pacote nesta data` : `${pct}% de desconto no pacote nesta data`,
    regra: titulos.length === 1 ? titulos[0]! : null,
    promocao,
    origens: [...(titulos.length === 1 ? [titulos[0]!] : []), ...(promocao ? [descricaoPromocao(promocao)] : [])],
  };
}

const MAX_PROMOCOES_NO_AVISO = 2;

/** Frase da faixa acima do calendário ("Economize 15% escolhendo de segunda a quinta."); null sem desconto à frente. */
export function avisoDescontoAgenda(regras: DescontosEmpresaPublicos | null | undefined, hojeIso: string, promocoes?: PromocoesPublicas | null): string | null {
  const dia = regras ? avisoEconomize(Object.values(regras).flat(), hojeIso) : null;
  // Fable r1 P3: a faixa mostra até 2 promoções; as demais viram "e mais N" (a legenda e cada dia mostram todas).
  const lista = promocoes?.lista ?? [];
  const promos = lista.slice(0, MAX_PROMOCOES_NO_AVISO).map((p) => `Promoção ${descricaoPromocao(p)}.`);
  const resto = lista.length - MAX_PROMOCOES_NO_AVISO;
  if (resto > 0) promos.push(resto === 1 ? "E mais 1 promoção." : `E mais ${resto} promoções.`);
  const frases = [...(dia ? [dia] : []), ...promos];
  return frases.length ? frases.join(" ") : null;
}

/** Nomes das promoções que aparecem em alguma data (para a legenda "Com promoção: Natal Kids"). */
export function promocoesNaLegenda(descontos: readonly (DescontoDoDia | null)[]): string[] {
  return [...new Set(descontos.map((d) => d?.promocao?.nome).filter((n): n is string => !!n))];
}
