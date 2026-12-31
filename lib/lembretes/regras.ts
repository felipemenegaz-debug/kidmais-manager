import { somarDias } from "../financeiro/calculos.ts";

/**
 * Lembretes de parcela e confirmação da festa: a lista dos próximos 30 dias (fatia 1a). Puro: sem banco, sem rede e sem
 * envio. A lista é sempre recalculada da situação atual, então rodar de novo não duplica nada.
 *
 * Regras aprovadas em 29/12/2026: parcela 3 dias antes e no dia; festa 10 e 5 dias antes; de segunda a sexta. Data que cai
 * no fim de semana é ANTECIPADA, nunca adiada. No máximo 1 mensagem por dia e 3 em 7 dias por telefone.
 */
export const HORIZONTE_DIAS = 30;
export const DIAS_PARCELA_ANTES = 3;
export const DIAS_FESTA = [10, 5] as const;
/** A confirmação só vale até este tanto de dias antes da festa; depois, a equipe liga. */
export const DIAS_FESTA_LIMITE = 3;
export const LIMITE_SEMANA = 3;

export type TipoLembrete = "PARCELA_ANTES" | "PARCELA_NO_DIA" | "FESTA" | "FESTA_SEGUNDA";

export type Motivo =
  | "CONTRATO_CANCELADO" | "FESTA_REMOVIDA" | "CONTRATO_SEM_ASSINATURA"
  | "PIX_PRONTO" | "PIX_CONFERIR" | "PIX_CONFERIDO_SEM_BAIXA" | "PIX_SEM_RESPOSTA" | "PIX_DESCONECTADO" | "FAMILIA_AVISOU"
  | "PEDIU_PARA_PARAR" | "CLIENTE_INATIVO" | "SEM_TELEFONE" | "FESTA_INCOMPLETA" | "LIMITE_DE_MENSAGENS"
  | "PAUSADO_FAMILIA" | "PAUSADO_MENSAGEM";
export const ehPausa = (m: Motivo | null): m is "PAUSADO_FAMILIA" | "PAUSADO_MENSAGEM" => m === "PAUSADO_FAMILIA" || m === "PAUSADO_MENSAGEM";

/** "Não enviar" (fatia 1b), com o id da pausa: por família (clienteId) e por mensagem, pela chave de cada parcela ou festa (chaveDaMensagem). */
export type Pausas = { familias: ReadonlyMap<string, string>; mensagens: ReadonlyMap<string, string> };
/** O vencimento ou a data da festa faz parte da chave: se mudar, é outra mensagem e a pausa antiga não vale para ela. */
export const chaveDaMensagem = (tipo: TipoLembrete, alvo: string, referencia: string) => `${tipo}:${alvo}:${referencia}`;

/** Quem recebe. `bloqueio` vem do cadastro e vale para todas as mensagens da família. */
export type Familia = { clienteId: string; nome: string; telefone: string | null; bloqueio: Motivo | null };

export type ParcelaAberta = {
  parcelaId: string; contratoId: string; festaId: string | null; clienteId: string;
  numero: number; total: number; saldoCentavos: number; vencimento: string; dataFesta: string; bloqueio: Motivo | null;
};
export type FestaProxima = {
  festaId: string; contratoId: string; clienteId: string; data: string; inicio: string | null; fim: string | null; convidados: number | null;
  bloqueio: Motivo | null;
};

export type ItemParcela = { parcelaId: string; contratoId: string; numero: number; total: number; saldoCentavos: number; dataFesta: string };
export type Lembrete = {
  chave: string; tipo: TipoLembrete; envio: string; clienteId: string; familia: string;
  /** Sempre preenchido numa mensagem livre; nulo só quando falta o número. */
  telefone: string | null;
  parcelas: ItemParcela[]; vencimento: string | null;
  festa: { festaId: string; contratoId: string; data: string; inicio: string | null; fim: string | null; convidados: number | null } | null;
  /** Data que a regra pediria, quando a mensagem mudou de dia. */
  previsto: string | null;
  /** Só na FESTA_SEGUNDA: o primeiro pedido da mesma festa também está nesta lista. */
  temPrimeiro: boolean;
  motivo: Motivo | null;
  /** Tudo que a mensagem junta, uma chave por parcela ou festa: pausar vale para isto, e só se nada mudou. */
  chaves: string[];
  /** Só na pausada: as pausas que "Voltar" desfaz. */
  pausas: string[];
};

const diaDaSemana = (dia: string) => new Date(`${dia}T12:00:00Z`).getUTCDay();
const util = (dia: string) => { const d = diaDaSemana(dia); return d !== 0 && d !== 6; };

/** O próprio dia, se for de segunda a sexta; senão, a sexta anterior. */
export function anteciparDiaUtil(dia: string) {
  let d = dia;
  while (!util(d)) d = somarDias(d, -1);
  return d;
}
function proximoDiaUtil(dia: string) {
  let d = somarDias(dia, 1);
  while (!util(d)) d = somarDias(d, 1);
  return d;
}

/** `validade`: último dia em que a mensagem ainda serve. */
type Candidato = Lembrete & { validade: string; prioridade: number };
const PRIORIDADE: Record<TipoLembrete, number> = { PARCELA_NO_DIA: 1, FESTA: 2, FESTA_SEGUNDA: 2, PARCELA_ANTES: 3 };

function candidato(tipo: TipoLembrete, alvo: string, referencia: string, ideal: string, validade: string, familia: Familia,
  resto: Pick<Lembrete, "parcelas" | "vencimento" | "festa" | "motivo">): Candidato {
  const envio = anteciparDiaUtil(ideal);
  const chave = chaveDaMensagem(tipo, alvo, referencia);
  return { chave, chaves: [chave], pausas: [], tipo, envio, previsto: envio === ideal ? null : ideal, temPrimeiro: false,
    // Antecipada pelo fim de semana só serve na própria sexta: passar para segunda seria adiar.
    validade: envio === ideal ? validade : envio, prioridade: PRIORIDADE[tipo],
    clienteId: familia.clienteId, familia: familia.nome, telefone: familia.telefone, ...resto };
}

/**
 * Parcelas livres da mesma família, com o mesmo vencimento e o mesmo aviso, viram uma mensagem com a soma. Parcela impedida
 * fica sozinha: o Pix de uma não segura o lembrete da outra. A pausa não entra aqui: ela separa a mensagem só depois de distribuir.
 */
function juntar(lista: Candidato[]): Candidato[] {
  const grupos = new Map<string, Candidato>();
  const saida: Candidato[] = [];
  for (const c of lista) {
    if (c.motivo || !c.vencimento) { saida.push(c); continue; }
    const k = `${c.tipo}|${c.clienteId}|${c.vencimento}`;
    const g = grupos.get(k);
    if (g) { g.parcelas.push(...c.parcelas); g.chaves.push(...c.chaves); }
    else { grupos.set(k, c); saida.push(c); }
  }
  return saida;
}

/**
 * Distribui as livres pelos dias, respeitando o limite por telefone. Quem não coube passa para o próximo dia útil enquanto
 * servir; passou da validade, fica com LIMITE_DE_MENSAGENS.
 */
function distribuir(livres: Candidato[], fim: string): Candidato[] {
  // Por telefone, só as últimas liberações: bastam para os dois limites, por mais antigo que seja o histórico.
  const enviadas = new Map<string, string[]>();
  const saida: Candidato[] = [];
  let espera: Candidato[] = [];
  const inicio = livres.reduce((m, c) => (c.envio < m ? c.envio : m), fim);
  const porDia = new Map<string, Candidato[]>();
  for (const c of livres) { const d = porDia.get(c.envio); if (d) d.push(c); else porDia.set(c.envio, [c]); }
  for (let dia = inicio; dia <= fim; dia = somarDias(dia, 1)) {
    if (!util(dia)) continue;
    const doDia = [...espera, ...(porDia.get(dia) ?? [])]
      .sort((a, b) => a.prioridade - b.prioridade || a.validade.localeCompare(b.validade) || a.chave.localeCompare(b.chave));
    espera = [];
    const semanaAtras = somarDias(dia, -7);
    for (const c of doDia) {
      const datas = enviadas.get(c.telefone!) ?? [];
      const semana = datas.filter((d) => d > semanaAtras).length;
      if (!datas.includes(dia) && semana < LIMITE_SEMANA) {
        enviadas.set(c.telefone!, [...datas, dia].slice(-LIMITE_SEMANA));
        saida.push(c.envio === dia ? c : { ...c, envio: dia, previsto: c.previsto ?? c.envio });
      } else if (proximoDiaUtil(dia) <= c.validade) {
        espera.push(c);
      } else {
        saida.push({ ...c, envio: dia, motivo: "LIMITE_DE_MENSAGENS" });
      }
    }
  }
  // Sobrou para depois da janela: entra na lista de amanhã, quando o dia aparecer.
  return saida;
}

/**
 * Separa da mensagem o que a equipe pausou, já com o dia decidido: a parte pausada guarda o lugar, e pausar ou voltar não muda o
 * dia de nenhuma outra. Quem já não coube no limite continua com esse motivo.
 */
function separarPausadas(c: Candidato, pausas: Pausas): Candidato[] {
  if (c.motivo) return [c];
  const daFamilia = pausas.familias.get(c.clienteId);
  if (daFamilia) return [{ ...c, motivo: "PAUSADO_FAMILIA", pausas: [daFamilia] }];
  const pausada = c.chaves.map((k) => pausas.mensagens.has(k));
  if (!pausada.includes(true)) return [c];
  const parte = (qual: boolean): Candidato => {
    const chaves = c.chaves.filter((_, i) => pausada[i] === qual);
    return { ...c, chave: chaves[0], chaves, parcelas: c.parcelas.filter((_, i) => pausada[i] === qual),
      ...(qual ? { motivo: "PAUSADO_MENSAGEM" as const, pausas: chaves.map((k) => pausas.mensagens.get(k)!) } : {}) };
  };
  return pausada.includes(false) ? [parte(true), parte(false)] : [parte(true)];
}

/**
 * Uma linha por parcela ou festa impedida (a primeira data), para a equipe não ver o mesmo problema duas vezes. As pausadas
 * aparecem todas: cada uma pode voltar sozinha.
 */
function umaPorAlvo(impedidas: Candidato[]): Candidato[] {
  const vistos = new Set<string>();
  return [...impedidas].sort(porData).filter((c) => {
    const alvo = ehPausa(c.motivo) ? c.chave : c.festa ? `F${c.festa.festaId}` : c.parcelas.map((p) => p.parcelaId).join("+");
    if (vistos.has(alvo)) return false;
    vistos.add(alvo);
    return true;
  });
}
const porData = (a: Lembrete, b: Lembrete) => a.envio.localeCompare(b.envio) || a.familia.localeCompare(b.familia, "pt-BR") || a.chave.localeCompare(b.chave);
const limpo = ({ validade: _v, prioridade: _p, ...l }: Candidato): Lembrete => { void _v; void _p; return l; };

/**
 * `inicio`: primeiro dia que ainda serve (hoje, ou amanhã depois das 18h). Nada anterior a ele aparece: o passado não sai.
 * A distribuição, porém, parte da parcela ou festa mais antiga da entrada, sem corte móvel: com um corte que anda junto com o
 * dia, o mesmo cadastro daria um plano diferente a cada manhã e o limite de 7 dias não valeria.
 * A pausa entra depois da distribuição: a mensagem pausada guarda o lugar dela, então pausar ou voltar não muda o dia das outras.
 */
export function montarLista(entrada: { inicio: string; familias: readonly Familia[]; parcelas: readonly ParcelaAberta[]; festas: readonly FestaProxima[]; pausas?: Pausas }) {
  const { inicio } = entrada;
  const pausas = entrada.pausas ?? { familias: new Map<string, string>(), mensagens: new Map<string, string>() };
  const fim = somarDias(inicio, HORIZONTE_DIAS - 1);
  const familias = new Map(entrada.familias.map((f) => [f.clienteId, f]));
  const motivoDe = (f: Familia, proprio: Motivo | null) => proprio ?? f.bloqueio ?? (f.telefone ? null : "SEM_TELEFONE");
  const todos: Candidato[] = [];
  for (const p of entrada.parcelas) {
    const f = familias.get(p.clienteId);
    if (!f || (p.saldoCentavos <= 0 && p.bloqueio !== "CONTRATO_CANCELADO")) continue;
    const resto = () => ({ parcelas: [{ parcelaId: p.parcelaId, contratoId: p.contratoId, numero: p.numero, total: p.total, saldoCentavos: p.saldoCentavos, dataFesta: p.dataFesta }],
      vencimento: p.vencimento, festa: null, motivo: motivoDe(f, p.bloqueio) });
    todos.push(candidato("PARCELA_ANTES", p.parcelaId, p.vencimento, somarDias(p.vencimento, -DIAS_PARCELA_ANTES), somarDias(p.vencimento, -1), f, resto()));
    // A do dia só serve no próprio dia do envio: adiada, chegaria depois do vencimento.
    todos.push(candidato("PARCELA_NO_DIA", p.parcelaId, p.vencimento, p.vencimento, anteciparDiaUtil(p.vencimento), f, resto()));
  }
  for (const e of entrada.festas) {
    const f = familias.get(e.clienteId);
    if (!f) continue;
    const incompleta = !e.inicio || !e.fim || e.convidados === null ? "FESTA_INCOMPLETA" as const : null;
    const resto = () => ({ parcelas: [], vencimento: null, motivo: motivoDe(f, e.bloqueio ?? incompleta),
      festa: { festaId: e.festaId, contratoId: e.contratoId, data: e.data, inicio: e.inicio, fim: e.fim, convidados: e.convidados } });
    const [primeira, segunda] = DIAS_FESTA.map((n) => somarDias(e.data, -n));
    // A primeira nunca escorrega até o dia da segunda: seriam dois pedidos iguais seguidos.
    todos.push(candidato("FESTA", e.festaId, e.data, primeira, somarDias(anteciparDiaUtil(segunda), -1), f, resto()));
    todos.push(candidato("FESTA_SEGUNDA", e.festaId, e.data, segunda, somarDias(e.data, -DIAS_FESTA_LIMITE), f, resto()));
  }
  const candidatos = juntar(todos.filter((c) => c.envio <= fim));
  const naJanela = (c: Candidato) => c.envio >= inicio;
  const distribuidas = distribuir(candidatos.filter((c) => !c.motivo), fim).filter(naJanela)
    .flatMap((c) => separarPausadas(c, pausas));
  const primeiros = new Set(distribuidas.filter((c) => c.tipo === "FESTA" && !c.motivo).map((c) => c.festa!.festaId));
  return {
    inicio, fim,
    livres: distribuidas.filter((c) => !c.motivo).sort(porData).map(limpo)
      .map((l) => (l.tipo === "FESTA_SEGUNDA" ? { ...l, temPrimeiro: primeiros.has(l.festa!.festaId) } : l)),
    impedidas: umaPorAlvo([...candidatos.filter((c) => c.motivo && naJanela(c)), ...distribuidas.filter((c) => c.motivo)]).map(limpo),
  };
}
