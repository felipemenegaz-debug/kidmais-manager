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
 */
import { avisoEconomize, regraDoDia, textoPercentual, type DescontosEmpresaPublicos } from "../../lib/comercial/descontos-dia.ts";
import type { DisponibilidadeDataPublica, PeriodoDisponibilidadePublica } from "../../lib/disponibilidade/services/models.ts";
import { PACOTES_CONTRATAVEIS_V1 } from "../../lib/comercial/pacotes-v1.ts";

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
};

/** Código do pacote da chave do mapa: na dona os sete V1 vêm pelo id da tela ("pocket"), os demais já pelo código. */
const CODIGO_POR_ID_V1 = new Map<string, string>(PACOTES_CONTRATAVEIS_V1.map(({ id, codigo }) => [id, codigo]));

/**
 * Pacotes que o período vende (P3-1 da F2, 10/12/2026): a oferta marca em cada horário livre os pacotes vendáveis para
 * os convidados e o salão (`pacotesVendaveis`). Sem a marca (oferta não aplicada), vale todo pacote do mapa.
 */
function vendeNoPeriodo(periodo: PeriodoDisponibilidadePublica): (chave: string) => boolean {
  const horarios = (periodo.horarios ?? []).filter((h) => h.status === "DISPONIVEL");
  if (!horarios.length || horarios.some((h) => !h.pacotesVendaveis)) return () => true;
  const codigos = new Set(horarios.flatMap((h) => h.pacotesVendaveis ?? []));
  return (chave) => codigos.has(CODIGO_POR_ID_V1.get(chave) ?? chave);
}

/** Desconto da data nos períodos que o cliente pode escolher (livres e sem bloqueio comercial). */
export function descontoDoDia(regras: DescontosEmpresaPublicos | null | undefined, dia: DisponibilidadeDataPublica | undefined): DescontoDoDia | null {
  if (!regras || !dia) return null;
  const livres = dia.periodos.filter((p) => p.status === "DISPONIVEL" && !p.motivoComercial);
  const listas = Object.entries(regras);
  if (!livres.length || !listas.length) return null;

  const achados: { pontos: number; titulo: string | null }[] = [];
  for (const periodo of livres) {
    const vende = vendeNoPeriodo(periodo);
    // Pacote que o período não vende (convidados, salão) não conta: nem o desconto dele, nem a falta dele. Se nenhuma
    // chave do mapa for vendável (mapa e oferta divergentes), conta tudo.
    const doPeriodo = listas.filter(([chave]) => vende(chave));
    for (const [, lista] of doPeriodo.length ? doPeriodo : listas) {
      const regra = regraDoDia(lista, dia.data, periodo.configuracaoId);
      const pontos = regra ? Math.max(0, Math.min(100, regra.percentual)) : 0;
      achados.push({ pontos, titulo: regra?.titulo ?? null });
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
  };
}

/** Frase da faixa acima do calendário ("Economize 15% escolhendo de segunda a quinta."); null sem desconto à frente. */
export function avisoDescontoAgenda(regras: DescontosEmpresaPublicos | null | undefined, hojeIso: string): string | null {
  if (!regras) return null;
  return avisoEconomize(Object.values(regras).flat(), hojeIso);
}
