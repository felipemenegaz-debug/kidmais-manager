/**
 * Desconto por dia da semana na agenda pública (/disponibilidade e /b/<código>/disponibilidade), 23/11/2026.
 *
 * Módulo PURO (sem React): o calendário volta a mostrar o selo "-15%", a faixa "Economize…" e o aviso no painel, como o
 * calendário do assistente fazia antes do fluxo "convidados primeiro". Usa só `comercial.descontosEmpresa`, as mesmas
 * regras que a cotação do servidor cobra; sem o campo (agenda sem empresa no escopo), não mostra desconto nenhum.
 *
 * Nesta tela o pacote ainda não foi escolhido. Por isso o dia olha, em cada período livre, todos os pacotes que ele vende
 * (`pacotesVendaveis` da oferta; P3-1 da F2, 10/12/2026), inclusive os sem regra de desconto:
 *   - mesmo percentual em todos → "-15%";
 *   - percentuais diferentes (ou algum pacote/período sem desconto) → "até 15%".
 * O valor de cada pacote só aparece na escolha do pacote, pela cotação.
 *
 * Fase 2 (154, 07/12/2026): a promoção de pacote da empresa (`comercial.promocoes`) soma ao desconto do dia, como a cotação
 * (teto de 50%; duas valendo = só a maior). Vale para todos os pacotes, então entra igual em todos os períodos livres.
 *
 * Pix à vista (29/12/2026): na agenda do cliente, o selo, a faixa e os cartões mostram o desconto já com o Pix à vista
 * (`comercial.pixAvista`), pela mesma conta da condição de pagamento.
 */
import { calcularCondicaoComercial, descontoTotalComPix, TETO_SOMA_PACOTE } from "../../lib/comercial/condicao-pagamento.ts";
import { aindaPodeValer, avisoEconomize, regraDoDia, textoPercentual, type DescontosEmpresaPublicos } from "../../lib/comercial/descontos-dia.ts";
import type { VendaDoDia } from "../../lib/comercial/oferta-intervalo.ts";
import { PACOTES_CONTRATAVEIS_V1 } from "../../lib/comercial/pacotes-v1.ts";
import { descricaoPromocao, promocaoDoDia, somarDescontos, type PromocaoPacotePublica, type PromocoesPublicas } from "../../lib/comercial/promocoes-pacote.ts";

/** De onde vem o desconto do pacote, em pontos já aplicados: a soma das partes é sempre `pontos`. */
export type PartesDoDesconto = {
  /** Regra do dia da semana. */
  dia: number;
  /** Desconto colocado só naquela data (Agenda); vale sozinho. */
  data: number;
  promocao: number;
  /** true quando o teto cortou parte da promoção. */
  limitado: boolean;
};

export type DescontoDoDia = {
  /** Maior percentual do dia, em pontos (15 = 15%). */
  pontos: number;
  /** Menor percentual entre os pacotes à venda no dia (0 = algum pacote sem desconto). */
  minimo: number;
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
  /** Composição do maior desconto (Agenda do buffet, 28/12/2026). */
  partes: PartesDoDesconto;
};

/** Desconto de um pacote numa data e horário, separado por origem: a mesma conta do selo e da cotação. */
export function descontoDoPacote(lista: DescontosEmpresaPublicos[string], data: string, configuracaoId: string | null | undefined,
  promocao: PromocaoPacotePublica | null): { pontos: number; titulo: string | null; somaPromocao: boolean; partes: PartesDoDesconto } {
  const regra = regraDoDia(lista, data, configuracaoId);
  const doDia = regra ? Math.max(0, Math.min(100, regra.percentual)) : 0;
  // Desconto de uma data: já é o total do pacote, a promoção não soma.
  const somaPromocao = promocao !== null && !regra?.especial;
  const pontos = somaPromocao ? somarDescontos(doDia, promocao!.percentual) : doDia;
  const daPromocao = Math.round((pontos - doDia) * 100) / 100;
  return { pontos, titulo: doDia > 0 ? regra?.titulo ?? null : null, somaPromocao, partes: {
    dia: regra?.especial ? 0 : doDia, data: regra?.especial ? doDia : 0, promocao: daPromocao,
    limitado: somaPromocao && daPromocao < promocao!.percentual,
  } };
}

/** Código do pacote da chave do mapa: na dona os sete V1 vêm pelo id da tela ("pocket"), os demais já pelo código. */
const CODIGO_POR_ID_V1 = new Map<string, string>(PACOTES_CONTRATAVEIS_V1.map(({ id, codigo }) => [id, codigo]));

/**
 * Pacotes que o período vende (P3-1 da F2, 10/12/2026): a oferta marca em cada horário livre os pacotes vendáveis para
 * os convidados e o salão (`pacotesVendaveis`). Sem a marca (oferta não aplicada), vale todo pacote do mapa.
 */
export function vendeNoPeriodo(periodo: VendaDoDia["periodos"][number]): (chave: string) => boolean {
  const horarios = (periodo.horarios ?? []).filter((h) => h.status === "DISPONIVEL");
  if (!horarios.length || horarios.some((h) => !h.pacotesVendaveis)) return () => true;
  const codigos = new Set(horarios.flatMap((h) => h.pacotesVendaveis ?? []));
  return (chave) => codigos.has(CODIGO_POR_ID_V1.get(chave) ?? chave);
}

/** Desconto da data nos períodos que o cliente pode escolher (livres e sem bloqueio comercial). */
export function descontoDoDia(regras: DescontosEmpresaPublicos | null | undefined, dia: VendaDoDia | undefined,
  promocoes?: PromocoesPublicas | null): DescontoDoDia | null {
  if (!dia || (!regras && !promocoes)) return null;
  const livres = dia.periodos.filter((p) => p.status === "DISPONIVEL" && !p.motivoComercial);
  const promocao = promocoes ? promocaoDoDia(promocoes.lista, dia.data, promocoes.hoje) : null;
  // Sem regra de dia mas com promoção: uma lista vazia, para a promoção valer sozinha em cada período livre.
  const listas: [string | null, DescontosEmpresaPublicos[string]][] = regras && Object.keys(regras).length ? Object.entries(regras) : promocao ? [[null, []]] : [];
  if (!livres.length || !listas.length) return null;

  const achados: ReturnType<typeof descontoDoPacote>[] = [];
  for (const periodo of livres) {
    const vende = vendeNoPeriodo(periodo);
    // Pacote que o período não vende (convidados, salão) não conta: nem o desconto dele, nem a falta dele. Se nenhuma
    // chave do mapa for vendável (mapa e oferta divergentes), conta tudo, para a promoção não sumir do período.
    const doPeriodo = listas.filter(([chave]) => chave === null || vende(chave));
    for (const [, lista] of doPeriodo.length ? doPeriodo : listas) {
      achados.push(descontoDoPacote(lista, dia.data, periodo.configuracaoId, promocao));
    }
  }

  const maximo = Math.max(...achados.map((a) => a.pontos));
  if (!(maximo > 0)) return null;
  const ate = achados.some((a) => a.pontos !== maximo);
  const pct = textoPercentual(maximo);
  // Só é origem do número mostrado se entrou nele (o maior pode ser o desconto de uma data, que não soma promoção).
  const promocaoNoDia = achados.some((a) => a.pontos === maximo && a.somaPromocao) ? promocao : null;
  const titulos = [...new Set(achados.filter((a) => a.pontos === maximo).map((a) => a.titulo).filter((t): t is string => !!t))];
  return {
    pontos: maximo,
    minimo: Math.min(...achados.map((a) => a.pontos)),
    ate,
    selo: ate ? `até ${pct}%` : `-${pct}%`,
    titulo: ate ? `Até ${pct}% de desconto no pacote nesta data` : `${pct}% de desconto no pacote nesta data`,
    regra: titulos.length === 1 ? titulos[0]! : null,
    promocao: promocaoNoDia,
    origens: [...(titulos.length === 1 ? [titulos[0]!] : []), ...(promocaoNoDia ? [descricaoPromocao(promocaoNoDia)] : [])],
    // Empate com origens diferentes: mostra o desconto colocado na data, que é o mais específico.
    partes: (achados.find((a) => a.pontos === maximo && a.partes.data > 0) ?? achados.find((a) => a.pontos === maximo)!).partes,
  };
}

/** Desconto do Pix à vista da empresa; `somaDia` = soma com os outros descontos em vez de entrar depois deles. */
export type PixAvista = { percentual: number; somaDia: boolean };

/** `comercial.pixAvista` da API, validado; ausente, sem formato ou 0% = null (selo só com os descontos do pacote). */
export function pixAvistaDoJson(valor: unknown): PixAvista | null {
  const v = valor as Partial<PixAvista> | null | undefined;
  return v && typeof v === "object" && Number.isInteger(v.percentual) && v.percentual! > 0 && v.percentual! <= 100 && typeof v.somaDia === "boolean"
    ? { percentual: v.percentual!, somaDia: v.somaDia } : null;
}

/**
 * Selo do dia para o cliente: o maior desconto do pacote já com o Pix à vista. Só em dia à venda (`livre`). Com o Pix é
 * sempre "até": depende da forma de pagamento. Sem Pix, o desconto do dia como ele é.
 */
export function seloDoCliente(desconto: DescontoDoDia | null, livre: boolean, pix: PixAvista | null): Pick<DescontoDoDia, "pontos" | "ate" | "selo" | "titulo" | "promocao"> | null {
  if (!pix || !livre) return desconto;
  // O teto da soma só vale para pacote com desconto do dia; com Pix acima dele, o pacote sem desconto pode ganhar mais.
  const pontos = Math.max(...[desconto?.pontos ?? 0, desconto?.minimo ?? 0].map((p) => descontoTotalComPix(p, pix.percentual, pix.somaDia)));
  const pct = textoPercentual(pontos);
  return { pontos, ate: true, selo: `até ${pct}%`, titulo: `Até ${pct}% de desconto no pacote nesta data, à vista no Pix`, promocao: desconto?.promocao ?? null };
}

/** Preço do pacote à vista no Pix, como a etapa de pagamento cobra (sem adicionais). null = sem desconto no Pix. */
export function pacoteNoPix(preco: { base: number; liquido: number; percentual: number }, pix: PixAvista | null): { valor: number; pontos: number } | null {
  if (!pix || !(preco.liquido > 0)) return null;
  const partes = { valorPacoteBase: preco.base, valorDescontoPacote: Math.round((preco.base - preco.liquido) * 100) / 100, valorAdicionais: 0 };
  return { valor: calcularCondicaoComercial(preco.liquido, "PIX_AVISTA", pix.percentual, pix.somaDia ? partes : null).valorFinalContrato,
    pontos: descontoTotalComPix(preco.percentual, pix.percentual, pix.somaDia) };
}

const MAX_PROMOCOES_NO_AVISO = 2;

/** Frase do Pix na faixa: só promete "mais X%" quando nenhuma combinação à frente bate no teto da soma; se bate, aponta o selo, que tem o total. */
function fraseDoPix(pix: PixAvista, regras: DescontosEmpresaPublicos | null | undefined, hojeIso: string, promocoes: readonly PromocaoPacotePublica[], comOutro: boolean): string {
  const pct = textoPercentual(pix.percentual);
  if (!pix.somaDia) return comOutro ? `Pague à vista no Pix e ganhe mais ${pct}% sobre o valor já com desconto.` : `Pague à vista no Pix e ganhe ${pct}% de desconto.`;
  const validas = Object.values(regras ?? {}).flat().filter((r) => aindaPodeValer(r, hojeIso));
  const outros = Math.max(0, ...validas.map((r) => r.percentual)) + Math.max(0, ...promocoes.map((p) => p.percentual));
  if (outros > 0 && outros + pix.percentual > TETO_SOMA_PACOTE) return "Veja no selo de cada data o desconto à vista no Pix.";
  return `Pague à vista no Pix e ganhe ${comOutro ? `mais ${pct}%` : `${pct}% de desconto`}.`;
}

/** Frase da faixa acima do calendário ("Economize 15% escolhendo de segunda a quinta. Pague à vista no Pix e ganhe mais 10%."); null sem desconto à frente. */
export function avisoDescontoAgenda(regras: DescontosEmpresaPublicos | null | undefined, hojeIso: string, promocoes?: PromocoesPublicas | null, pix?: PixAvista | null): string | null {
  const dia = regras ? avisoEconomize(Object.values(regras).flat(), hojeIso) : null;
  // Fable r1 P3: a faixa mostra até 2 promoções; as demais viram "e mais N" (a legenda e cada dia mostram todas).
  const lista = promocoes?.lista ?? [];
  const promos = lista.slice(0, MAX_PROMOCOES_NO_AVISO).map((p) => `Promoção ${descricaoPromocao(p)}.`);
  const resto = lista.length - MAX_PROMOCOES_NO_AVISO;
  if (resto > 0) promos.push(resto === 1 ? "E mais 1 promoção." : `E mais ${resto} promoções.`);
  const doPix = pix ? [fraseDoPix(pix, regras, hojeIso, lista, Boolean(dia || promos.length))] : [];
  const frases = [...(dia ? [dia] : []), ...promos, ...doPix];
  return frases.length ? frases.join(" ") : null;
}

/** Nomes das promoções que aparecem em alguma data (para a legenda "Com promoção: Natal Kids"). */
export function promocoesNaLegenda(descontos: readonly (Pick<DescontoDoDia, "promocao"> | null)[]): string[] {
  return [...new Set(descontos.map((d) => d?.promocao?.nome).filter((n): n is string => !!n))];
}
