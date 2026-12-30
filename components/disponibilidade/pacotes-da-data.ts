/**
 * Agenda do cliente: pacote e horário na mesma tela (D-AG-1 e D-AG-2, aprovadas por Felipe em 28/12/2026).
 *
 * Módulo PURO (sem React). A agenda diz, por horário configurado e por início, quais pacotes o servidor vende
 * (`pacotesVendaveis`: regra do pacote, preço e salão livre). Aqui isso vira o contrário: por pacote, os inícios que o
 * cliente pode escolher, sem o nome interno do horário ("Noite 2") e sem o mesmo início repetido.
 */
import type { DisponibilidadeDataPublica, HorarioCandidatoPublico, PeriodoDisponibilidadePublica } from "../../lib/disponibilidade/services/models.ts";
import { codigoServidorDoPacoteDaMarca, type FatosPacote, type PacoteExibido } from "../fechamento/pacotes-tela.ts";

/**
 * D-AG-2, revista por Felipe em 30/12/2026: vale a margem do cadastro ("a Noite começa às 17:00 e aceita até as 19:00").
 * Os 30 minutos são a troca livre em volta de cada botão; mais longe que isso, o início só vale no horário configurado
 * a que ele pertence (`inicioPublico`), para a Noite 2 não vender às 17:00 um pacote que a Noite não vende.
 */
export const LIMITE_TROCA_INICIO_MINUTOS = 30;
const HORARIO_LIVRE = "HORARIO_LIVRE";

/** Quantos pacotes aparecem antes de "Ver mais". */
export const PACOTES_VISIVEIS = 4;

type Preco = NonNullable<PacoteExibido["precoData"]>;
export type InicioDoPacote = {
  inicio: string;
  fim: string;
  configuracaoId: string;
  codigoPeriodo: string;
  ajusteMinutos: number;
  preco: Preco;
};
export type PacoteDaData = {
  id: string;
  codigo: string;
  nome: string;
  descricao: string;
  destaque: string | null;
  /** Os botões, em ordem: o padrão de cada horário configurado e os inícios a mais de 30 minutos; no horário livre, todos. */
  inicios: InicioDoPacote[];
  /** true = o buffet deixa o cliente escolher qualquer início (lista, não botões). */
  livre: boolean;
  menorPreco: number;
  /** Os inícios têm preços diferentes ("a partir de"). */
  precoVaria: boolean;
};
export type PacoteForaDaData = { id: string; codigo: string; nome: string; motivo: string; sobConsulta: boolean; proximaData: string | null };

/** Distância do início até o padrão do horário, quando esse horário configurado o alcança; null = não alcança. */
function distancia(p: PeriodoDisponibilidadePublica, inicio: string): number | null {
  if (p.horarioInicioPadrao === inicio) return 0;
  const h = p.horarios.find((x) => x.inicio === inicio);
  return h ? Math.abs(h.ajusteMinutos) : null;
}

/**
 * O início pode ser oferecido ao cliente: a até 30 minutos do padrão, ou mais longe quando nenhum outro horário
 * configurado do dia está mais perto dele (livre ou não, vendendo o pacote ou não). `periodos`: o dia como o servidor
 * devolveu. O horário livre não tem início padrão: o ajuste é a própria hora.
 */
export function inicioPublico(periodos: readonly PeriodoDisponibilidadePublica[], p: PeriodoDisponibilidadePublica, h: Pick<HorarioCandidatoPublico, "inicio" | "ajusteMinutos">) {
  const longe = Math.abs(h.ajusteMinutos);
  if (p.codigo === HORARIO_LIVRE || longe <= LIMITE_TROCA_INICIO_MINUTOS) return true;
  return periodos.every((outro) => outro.configuracaoId === p.configuracaoId || (distancia(outro, h.inicio) ?? Infinity) >= longe);
}

/** Dia só com os inícios que o cliente pode escolher; período que fica sem nenhum deixa de contar como disponível. */
export function diaComInicioPublico(dia: DisponibilidadeDataPublica): DisponibilidadeDataPublica {
  return { ...dia, periodos: dia.periodos.map((p) => {
    const horarios = p.horarios.filter((h) => inicioPublico(dia.periodos, p, h));
    return { ...p, horarios, status: p.status === "DISPONIVEL" && horarios.some((h) => h.status === "DISPONIVEL") ? "DISPONIVEL" as const : "INDISPONIVEL" as const };
  }) };
}

const vende = (h: HorarioCandidatoPublico, codigo: string) => h.status === "DISPONIVEL" && (!h.pacotesVendaveis || h.pacotesVendaveis.includes(codigo));
const periodosLivres = (dia: DisponibilidadeDataPublica) => dia.periodos.filter((p) => p.status === "DISPONIVEL");

/** Horários configurados da data que precisam de preço. */
export function horariosComPreco(dia: DisponibilidadeDataPublica | undefined) {
  return dia ? periodosLivres(dia).map((p) => p.configuracaoId) : [];
}

function comoInicio(p: PeriodoDisponibilidadePublica, h: HorarioCandidatoPublico, preco: Preco): InicioDoPacote {
  return { inicio: h.inicio, fim: h.fim, configuracaoId: p.configuracaoId, codigoPeriodo: p.codigo, ajusteMinutos: h.ajusteMinutos, preco };
}

/** Do mesmo início em dois horários, fica o mais perto do horário padrão; no empate, o mais barato. */
const melhor = (a: InicioDoPacote, b: InicioDoPacote) =>
  Math.abs(a.ajusteMinutos) - Math.abs(b.ajusteMinutos) || a.preco.liquido - b.preco.liquido;

type Precos = Readonly<Record<string, Preco | null | undefined>> | undefined;

/**
 * Botões de um horário configurado: o padrão (ou o mais perto dele que estiver livre) e, para antes e para depois, cada
 * início a mais de 30 minutos do último botão. Assim todo início à venda é um botão ou está a até 30 minutos de um.
 */
function botoesDoHorario(vendidos: readonly InicioDoPacote[]): InicioDoPacote[] {
  const [padrao, ...resto] = [...vendidos].sort((a, b) => melhor(a, b) || a.inicio.localeCompare(b.inicio));
  if (!padrao) return [];
  const botoes = [padrao];
  for (const lado of [-1, 1]) {
    let ultimo = padrao.ajusteMinutos;
    for (const i of resto.filter((x) => (x.ajusteMinutos - padrao.ajusteMinutos) * lado > 0).sort((a, b) => (a.ajusteMinutos - b.ajusteMinutos) * lado)) {
      if (Math.abs(i.ajusteMinutos - ultimo) <= LIMITE_TROCA_INICIO_MINUTOS) continue;
      botoes.push(i);
      ultimo = i.ajusteMinutos;
    }
  }
  return botoes;
}

/** O botão a que um início pertence: o mais perto no mesmo horário configurado; no empate, o mais cedo. */
export function botaoDoInicio(inicios: readonly InicioDoPacote[], escolhido: InicioDoPacote): InicioDoPacote | null {
  const longe = (i: InicioDoPacote) => Math.abs(i.ajusteMinutos - escolhido.ajusteMinutos);
  return inicios.filter((i) => i.configuracaoId === escolhido.configuracaoId).sort((a, b) => longe(a) - longe(b) || a.ajusteMinutos - b.ajusteMinutos)[0] ?? null;
}

/**
 * Inícios de um pacote na data: os botões de cada horário configurado. Início
 * sem preço publicado não é oferecido: a cotação da etapa seguinte o recusaria.
 */
export function iniciosDoPacote(dia: DisponibilidadeDataPublica, codigo: string, precos: Precos): InicioDoPacote[] {
  const porInicio = new Map<string, InicioDoPacote>();
  for (const p of periodosLivres(dia)) {
    const preco = precos?.[p.configuracaoId];
    if (!preco) continue;
    const vendidos = p.horarios.filter((h) => vende(h, codigo)).map((h) => comoInicio(p, h, preco));
    const oferecidos = p.codigo === HORARIO_LIVRE ? vendidos : botoesDoHorario(vendidos);
    for (const i of oferecidos) {
      const atual = porInicio.get(i.inicio);
      if (!atual || melhor(i, atual) < 0) porInicio.set(i.inicio, i);
    }
  }
  return [...porInicio.values()].sort((a, b) => a.inicio.localeCompare(b.inicio));
}

/** Troca de início em até 30 minutos em volta do botão escolhido, no mesmo horário configurado; início de outro botão não se repete. */
export function ajustesDoInicio(dia: DisponibilidadeDataPublica, codigo: string, escolhido: InicioDoPacote, inicios: readonly InicioDoPacote[]): InicioDoPacote[] {
  const p = dia.periodos.find((x) => x.configuracaoId === escolhido.configuracaoId);
  if (!p || p.codigo === HORARIO_LIVRE) return [];
  const botao = botaoDoInicio(inicios, escolhido);
  const outros = new Set(inicios.filter((i) => i.configuracaoId !== p.configuracaoId).map((i) => i.inicio));
  const lista = p.horarios.filter((h) => vende(h, codigo) && !outros.has(h.inicio))
    .map((h) => comoInicio(p, h, escolhido.preco)).filter((i) => botaoDoInicio(inicios, i) === botao).sort((a, b) => a.inicio.localeCompare(b.inicio));
  return lista.length > 1 ? lista : [];
}

/** O pedido (clique ou endereço) ainda oferecido na data; null = deixou de valer. */
export function inicioEscolhido(dia: DisponibilidadeDataPublica | undefined, pacote: PacoteDaData | undefined, pedido: { inicio: string; configuracaoId?: string }): InicioDoPacote | null {
  if (!dia || !pacote) return null;
  const doHorario = (i: InicioDoPacote) => i.inicio === pedido.inicio && (!pedido.configuracaoId || i.configuracaoId === pedido.configuracaoId);
  return pacote.inicios.find(doHorario)
    ?? pacote.inicios.flatMap((i) => ajustesDoInicio(dia, pacote.codigo, i, pacote.inicios)).find(doHorario) ?? null;
}

/** Próxima data (a mais perto da escolhida, de hoje em diante, já carregada) em que o pacote é vendido. */
export function proximaDataDoPacote(porData: Readonly<Record<string, DisponibilidadeDataPublica>>, codigo: string, data: string, hoje: string): string | null {
  const ms = (d: string) => Date.parse(`${d}T12:00:00Z`);
  return Object.values(porData)
    .filter((d) => d.data >= hoje && d.data !== data && periodosLivres(d).some((p) => p.horarios.some((h) => h.pacotesVendaveis?.includes(codigo))))
    .sort((a, b) => Math.abs(ms(a.data) - ms(data)) - Math.abs(ms(b.data) - ms(data)) || a.data.localeCompare(b.data))[0]?.data ?? null;
}

/**
 * Pacotes da data: os que têm início e preço, e os que não atendem (com o motivo).
 * Ordem: no endereço atual, o mais escolhido, os demais do catálogo pelo preço e, por fim, os extras; no endereço de
 * um buffet, a ordem que ele definiu na tela de Pacotes.
 * `diaDoPacote`: a agenda na duração do pacote (só muda no horário livre).
 */
export function pacotesDaData({ exibidos, fatos, dia, diaDoPacote, porData, kidmais, convidados, hoje }: {
  exibidos: readonly PacoteExibido[]; fatos: FatosPacote; dia: DisponibilidadeDataPublica;
  diaDoPacote?: (codigo: string) => DisponibilidadeDataPublica;
  porData: Readonly<Record<string, DisponibilidadeDataPublica>>; kidmais: boolean; convidados: number; hoje: string;
}): { atendem: PacoteDaData[]; naoAtendem: PacoteForaDaData[] } {
  const atendem: PacoteDaData[] = [];
  const naoAtendem: PacoteForaDaData[] = [];
  for (const item of exibidos) {
    const codigo = codigoServidorDoPacoteDaMarca(kidmais, item.id) ?? item.id;
    const fato = fatos[codigo];
    // Pacote do catálogo fixo que o servidor não devolveu: a empresa não o vende.
    if (!fato) continue;
    const sobConsulta = kidmais && codigo === "PIZZA_PARTY";
    const inicios = sobConsulta ? [] : iniciosDoPacote(diaDoPacote?.(codigo) ?? dia, codigo, fato.precosPorHorario);
    if (inicios.length) {
      const valores = inicios.map((i) => i.preco.liquido);
      const menorPreco = Math.min(...valores);
      atendem.push({ id: item.id, codigo, nome: item.nome, descricao: fato.descricao ?? "", destaque: item.destaque, inicios,
        livre: inicios.some((i) => i.codigoPeriodo === HORARIO_LIVRE), menorPreco, precoVaria: valores.some((v) => v !== menorPreco) });
      continue;
    }
    const acima = fato.convidadosMaximos != null && convidados > fato.convidadosMaximos;
    naoAtendem.push({ id: item.id, codigo, nome: item.nome, sobConsulta,
      motivo: sobConsulta ? "Sob consulta" : acima ? `Atende até ${fato.convidadosMaximos} convidados` : "Não atende nesta data",
      proximaData: sobConsulta || acima ? null : proximaDataDoPacote(porData, codigo, dia.data, hoje) });
  }
  if (kidmais) {
    const grupo = (p: PacoteDaData) => (p.destaque === "Mais escolhida" ? 0 : p.id === p.codigo ? 2 : 1);
    atendem.sort((a, b) => grupo(a) - grupo(b) || a.menorPreco - b.menorPreco);
  }
  return { atendem, naoAtendem };
}

/** Os primeiros da lista; o pacote escolhido nunca some atrás de "Ver mais". */
export function pacotesVisiveis(atendem: readonly PacoteDaData[], verTodos: boolean, escolhido?: string): PacoteDaData[] {
  return verTodos ? [...atendem] : atendem.filter((p, i) => i < PACOTES_VISIVEIS || p.codigo === escolhido);
}

/** Escolha que volta pelo endereço ("Alterar data ou horário" e o botão voltar): só data que o calendário alcança. */
export function escolhaDaUrl(busca: string, hoje: string): { data: string; pacote: string; inicio: string } | null {
  const p = new URLSearchParams(busca);
  const data = p.get("data") ?? "";
  const partes = /^(\d{4})-(\d{2})-(\d{2})$/.exec(data);
  if (!partes || data < hoje) return null;
  const [ano, mes, dia] = partes.slice(1).map(Number);
  if (mes < 1 || mes > 12 || dia < 1 || dia > new Date(Date.UTC(ano, mes, 0)).getUTCDate() || ano > Number(hoje.slice(0, 4)) + 3) return null;
  const pacote = p.get("pacote") ?? "";
  const inicio = p.get("inicio") ?? "";
  const valida = /^[A-Z][A-Z0-9_]{1,49}$/.test(pacote) && /^([01]\d|2[0-3]):[0-5]\d$/.test(inicio);
  return { data, pacote: valida ? pacote : "", inicio: valida ? inicio : "" };
}

/** O contrário: a volta para a agenda com o que já foi escolhido. */
export function buscaDaAgenda({ convidados, data, pacote, inicio }: { convidados: number | null; data?: string | null; pacote?: string | null; inicio?: string | null }): string {
  if (!convidados) return "";
  const p = new URLSearchParams({ convidados: String(convidados) });
  if (data) p.set("data", data);
  if (data && pacote && inicio) { p.set("pacote", pacote); p.set("inicio", inicio); }
  return `?${p}`;
}

/** Teto da rota de pacotes por consulta (`configuracoes`); buffet com mais horários no dia consulta em lotes. */
export const HORARIOS_POR_CONSULTA = 12;

export function lotesDeHorarios(ids: readonly string[]): string[][] {
  return Array.from({ length: Math.ceil(ids.length / HORARIOS_POR_CONSULTA) }, (_, n) => ids.slice(n * HORARIOS_POR_CONSULTA, (n + 1) * HORARIOS_POR_CONSULTA));
}

/** Junta os lotes: os dados do pacote são os mesmos em todos; os preços por horário se somam. */
export function juntarFatos(lotes: readonly (readonly (FatosPacote[string] & { codigo: string })[])[]): FatosPacote {
  const fatos: FatosPacote = {};
  for (const p of lotes.flat()) fatos[p.codigo] = { ...p, precosPorHorario: { ...fatos[p.codigo]?.precosPorHorario, ...p.precosPorHorario } };
  return fatos;
}
