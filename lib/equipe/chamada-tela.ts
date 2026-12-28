import { normalizarChave } from './regra-calculo.ts';
import type { ResumoDaEquipe } from './chamar.ts';
import { diaEHora } from './convites-mensagem.ts';
import { localSaoPaulo } from './domain.ts';

/**
 * Equipe da festa, tela B2 (22/12/2026): chamada em lote vista por função. Regras puras da tela, sem banco e sem React.
 *
 * - Uma linha por função com vaga aberta: "Garçom 3 de 5" (titulares nas vagas abertas de 5 vagas abertas). A regra do pacote
 *   só aparece como aviso, nunca como denominador.
 * - Etiquetas por pessoa, uma por pessoa e pela situação mais forte: confirmou (titular) > aguardando resposta (convite aberto)
 *   > lista de espera > recusou ou o prazo venceu. O que sobra das vagas abertas sem ninguém aparece como "lugar vazio".
 * - Turnos: as vagas livres da função (sem titular e sem turno a revisar) agrupadas pelos termos que o servidor compara
 *   (função com a grafia exata, início, fim e tarefas). Cada grupo tem uma âncora: a vaga mandada no chamar_pessoas.
 *   Lugares vazios, bloqueios e pendentes são contados por grupo (r12, P2 do Astra): o servidor só oferece o grupo da âncora.
 * - Candidatos: primeiro quem trabalhou nesta função na última festa, depois os profissionais do buffet com a função no
 *   cadastro e, recolhidos, os de outras funções. Fica de fora quem está inativo, já é titular no turno escolhido ou já tem convite
 *   vivo (aguardando ou na espera) nele: o servidor recusaria. Em outro turno da mesma função a pessoa pode ser chamada.
 * - Mensagens: a do grupo leva o primeiro nome e o link pessoal de cada um; o lembrete não leva link (o link já foi mandado e
 *   só existe na memória da tela que o criou).
 * Nada daqui envia mensagem: a tela copia o texto ou abre o WhatsApp de quem está usando.
 */

export type EstadoConviteChamada = 'ABERTA' | 'ACEITA' | 'ESPERA' | 'RECUSADA' | 'VENCIDA' | 'REVOGADA';
export type ConviteDaChamada = {
  ofertaId: string; prestadorId: string; nome: string; telefone: string | null; estado: EstadoConviteChamada; prazo: string; criadoEm: string;
  encerradaEm: string | null; motivoFim: string | null; linkAbertoEm: string | null; emissoes: number; escaladaDireto: boolean; vagaOcupada: string | null;
  aceiteEncerrado: { vagaId: string; motivo: string | null } | null; valorCentavos?: number | null;
};
export type EsperaDaChamada = { ofertaId: string; prestadorId: string; nome: string; desde: string; podeReabrir: boolean };
export type ChamadaDaTela = {
  chamadaId: string; vagaId: string; funcao: string | null; vagas: string[]; livres: number; aguardandoResposta: number; ativa: boolean;
  convites: ConviteDaChamada[]; espera: EsperaDaChamada[]; primeiraDaEspera: { ofertaId: string; nome: string } | null; aviso: string | null;
};
export type UltimaFesta = { data: string; porFuncao: Array<{ funcao: string; pessoas: Array<{ prestadorId: string; nome: string }> }> } | null;
export type VagaDaLinha = {
  id: string; funcao: string; tarefas: string; inicio: string; fim: string; encerrada: boolean; revisar: unknown | null;
  titular: { prestadorId: string; nome: string; tipo?: string } | null;
};
/** Convite individual (F2) aguardando numa vaga: entra na etiqueta e bloqueia a pessoa na chamada (o servidor também recusa). */
export type ConviteIndividual = { vagaId: string; convite: { id: string; prestadorId: string; nome: string; prazo: string; telefone?: string | null; linkAbertoEm?: string | null } | null;
  /** Lista de reservas da vaga (sem as removidas), para o limite de 50 por vaga. */
  reservas?: ReadonlyArray<{ prestadorId: string; nome: string }>;
  historico?: ReadonlyArray<{ id: string; prestadorId?: string; nome: string; estado: string; prazo?: string; encerradaEm?: string | null }> };
export type FuncaoDaRegra = { chave: string; rotulo: string; exigidas: number; soNaFesta?: boolean };

export type SituacaoEtiqueta = 'ok' | 'esp' | 'espera' | 'nao';
export type Etiqueta = { prestadorId: string; nome: string; situacao: SituacaoEtiqueta; texto: string };
/**
 * Turno da linha. `livresIds`: as vagas sem titular (destino da escala direta). `ancoras`: as vagas que o chamar_pessoas aceita,
 * primeiro as livres e depois as ocupadas do mesmo grupo (r14, P2 do Astra: o servidor aceita vaga ocupada quando o grupo tem
 * outra livre). `guardadas`: vagas livres guardadas para reaberturas da espera, fora de `livres`.
 */
export type TurnoDaLinha = { chave: string; ancoraId: string; ancoras: string[]; livresIds: string[]; inicio: string; fim: string; tarefas: string; livres: number; guardadas: number };
export type LinhaDaFuncao<V extends VagaDaLinha = VagaDaLinha> = {
  funcao: string; chave: string; abertas: number; confirmados: number; faltam: number; aguardando: number; vazios: number;
  pessoas: Etiqueta[]; vagas: V[]; turnos: TurnoDaLinha[]; turnosEscala: TurnoDaLinha[]; chamadas: ChamadaDaTela[]; avisoDaRegra: string | null;
};

/** Pessoas por chamada: o mesmo limite do schema do chamar_pessoas (convites-schema.ts, max 20). */
export const LIMITE_PESSOAS = 20;
export const TEXTO_SITUACAO: Record<SituacaoEtiqueta, string> = { ok: 'confirmou', esp: 'aguardando resposta', espera: 'lista de espera', nao: 'recusou ou o prazo venceu' };
/** Proposta C: a linha da pessoa diz qual dos dois aconteceu. */
/** Quando o convite acabou sem aceite, no horário local. O vencido acaba no prazo (com os segundos): o
 * registro do vencimento só é feito na leitura seguinte e pode faltar ou vir depois de outro desfecho. */
function quandoAcabou(estado: 'RECUSADA' | 'VENCIDA', x: { prazo?: string; encerradaEm?: string | null }) {
  const prazo = estado === 'VENCIDA' && x.prazo ? new Date(x.prazo) : null;
  return prazo && !Number.isNaN(prazo.getTime()) ? localSaoPaulo(prazo) + prazo.toISOString().slice(16, 19) : x.encerradaEm ?? '';
}
const TEXTO_SEM_ACEITE = { RECUSADA: 'recusou', VENCIDA: 'não respondeu no prazo' } as const;
export const MSG_ESPERA_EXPLICA = 'Pode chamar mais gente que lugares: os primeiros que aceitarem ficam, os outros vão para a lista de espera.';
export const MSG_NAO_ENVIA = 'O iA.Fest não envia nada: você abre o WhatsApp ou copia a mensagem e manda do seu celular.';
export const MSG_REPETIDA_SEM_LINKS = 'A chamada já estava criada: os links não voltam. Em cada pessoa aguardando, toque em Gerar link novo para montar a mensagem.';
export const MSG_JA_COMBINEI_UMA = 'Já combinei com ela vale para uma pessoa por vez: marque só uma.';
export const MSG_SEM_TURNO_LIVRE = 'Todas as vagas abertas desta função já têm titular. Use +1 vaga para chamar mais gente.';
export const MSG_TURNO_A_REVISAR = 'As vagas livres desta função estão com o turno a revisar: abra Vagas desta função e revise o turno antes de chamar.';
export const MSG_VAGA_GUARDADA = 'A vaga livre desta função está guardada para quem foi reaberto da lista de espera: espere a resposta ou use +1 vaga.';
export const MSG_RESERVAS_CHEIAS = 'As vagas deste turno já têm 50 pessoas na lista: chame menos gente ou use +1 vaga.';
/** Limite de reservas por vaga, o mesmo do servidor (convites-chamada.ts, LIMITE_RESERVAS). */
export const LIMITE_RESERVAS = 50;
export const MSG_GRUPO_NOMES_IGUAIS = 'Duas pessoas desta lista têm o mesmo nome: mande uma mensagem por pessoa para cada uma saber qual link é o dela.';
const PESO: Record<SituacaoEtiqueta, number> = { ok: 4, esp: 3, espera: 2, nao: 1 };

const plural = (n: number, um: string, varios: string) => (n === 1 ? `1 ${um}` : `${n} ${varios}`);
/** O grupo de vagas iguais para o servidor: a função entra com a grafia exata ("Monitor" e "MONITOR" são grupos diferentes lá). */
const chaveDoTurno = (v: Pick<VagaDaLinha, 'funcao' | 'inicio' | 'fim' | 'tarefas'>) => `${v.funcao}|${v.inicio}|${v.fim}|${v.tarefas.trim()}`;
/**
 * Grupo de cada vaga aberta da linha. Vaga com turno a revisar fica sozinha (r13, P2 do Astra): o servidor a tira do grupo da
 * chamada até a revisão. O grupo de uma chamada vem das vagas que o servidor diz serem dela; na falta, da âncora.
 */
const gruposDaLinha = (vagas: readonly VagaDaLinha[]) => new Map(vagas.map(v => [v.id, v.revisar ? `revisar|${v.id}` : chaveDoTurno(v)] as const));
/** Turnos locais "AAAA-MM-DDTHH:MM[:SS]" que se sobrepõem; encostados não (como `conflita` em domain.ts). Sem segundos vale ":00". */
const turnosSeSobrepoem = (a: Pick<VagaDaLinha, 'inicio' | 'fim'>, b: Pick<VagaDaLinha, 'inicio' | 'fim'>) => {
  const m = (s: string) => (s.length === 16 ? `${s}:00` : s.slice(0, 19));
  return m(a.inicio) < m(b.fim) && m(b.inicio) < m(a.fim);
};
const grupoDaChamada = (c: Pick<ChamadaDaTela, 'vagaId' | 'vagas'>, grupos: ReadonlyMap<string, string>) => c.vagas.map(x => grupos.get(x)).find(Boolean) ?? grupos.get(c.vagaId) ?? null;

/** As vagas abertas agrupadas por função (na ordem em que aparecem), com as etiquetas, os turnos livres e as chamadas da função. */
export function linhasPorFuncao<V extends VagaDaLinha>(vagas: readonly V[], o: { chamadas?: readonly ChamadaDaTela[] | null; individuais?: readonly ConviteIndividual[] | null; regra?: readonly FuncaoDaRegra[] | null }): LinhaDaFuncao<V>[] {
  const ordem: string[] = [];
  const porChave = new Map<string, V[]>();
  for (const v of vagas) {
    if (v.encerrada) continue;
    const k = normalizarChave(v.funcao);
    if (!porChave.has(k)) { porChave.set(k, []); ordem.push(k); }
    porChave.get(k)!.push(v);
  }
  return ordem.map(chave => {
    const abertas = porChave.get(chave)!;
    const ids = new Set(abertas.map(v => v.id));
    const chamadas = (o.chamadas ?? []).filter(c => (c.funcao !== null && normalizarChave(c.funcao) === chave) || ids.has(c.vagaId));
    const etiquetas = new Map<string, Etiqueta>(), desfechoEm = new Map<string, string>();
    const marcar = (prestadorId: string, nome: string, situacao: SituacaoEtiqueta, texto = TEXTO_SITUACAO[situacao], em = '') => {
      const atual = etiquetas.get(prestadorId);
      // Recusa e prazo vencido têm o mesmo peso: vale o desfecho mais recente (proposta C, P2 do Astra).
      const maisNovo = situacao === 'nao' && atual?.situacao === 'nao' && em > (desfechoEm.get(prestadorId) ?? '');
      if (!atual || PESO[situacao] > PESO[atual.situacao] || maisNovo) { etiquetas.set(prestadorId, { prestadorId, nome, situacao, texto }); desfechoEm.set(prestadorId, em); }
    };
    for (const v of abertas) if (v.titular) marcar(v.titular.prestadorId, v.titular.nome, 'ok');
    for (const i of o.individuais ?? []) if (ids.has(i.vagaId) && i.convite) marcar(i.convite.prestadorId, i.convite.nome, 'esp');
    // Desfecho dos convites individuais (r13 e r14, P2 do Astra): pelo id da pessoa que o histórico traz, mesmo com a reserva já
    // removida ou com homônimas. Ofertas das chamadas ficam com a chamada.
    const daChamada = new Set(chamadas.flatMap(c => c.convites.map(x => x.ofertaId)));
    for (const i of o.individuais ?? []) {
      if (!ids.has(i.vagaId)) continue;
      for (const h of i.historico ?? []) {
        if (daChamada.has(h.id) || (h.estado !== 'RECUSADA' && h.estado !== 'VENCIDA')) continue;
        if (h.prestadorId) marcar(h.prestadorId, h.nome, 'nao', TEXTO_SEM_ACEITE[h.estado], quandoAcabou(h.estado, h));
      }
    }
    for (const c of chamadas) for (const x of c.convites) {
      // Escalada direto depois do convite: a etiqueta vem da escala (titular), não do convite.
      if (x.escaladaDireto) continue;
      if (x.estado === 'ABERTA') marcar(x.prestadorId, x.nome, 'esp');
      else if (x.estado === 'ESPERA') marcar(x.prestadorId, x.nome, 'espera');
      else if (x.estado === 'RECUSADA' || x.estado === 'VENCIDA') marcar(x.prestadorId, x.nome, 'nao', TEXTO_SEM_ACEITE[x.estado], quandoAcabou(x.estado, x));
    }
    const pessoas = [...etiquetas.values()].sort((a, b) => PESO[b.situacao] - PESO[a.situacao] || a.nome.localeCompare(b.nome, 'pt-BR'));
    const confirmados = abertas.filter(v => v.titular).length;
    // Quem aguarda resposta conta pelos convites abertos, não pela etiqueta (r13, P3 do Astra: titular de manhã convidada à tarde).
    const aguardandoIds = new Set<string>();
    for (const i of o.individuais ?? []) if (ids.has(i.vagaId) && i.convite) aguardandoIds.add(i.convite.prestadorId);
    for (const c of chamadas) for (const x of c.convites) if (x.estado === 'ABERTA' && !x.escaladaDireto) aguardandoIds.add(x.prestadorId);
    const aguardando = aguardandoIds.size;
    const faltam = abertas.length - confirmados;
    // Lugares vazios por grupo (r12, P2 do Astra): quem aguarda de manhã não preenche a vaga da tarde.
    const grupos = gruposDaLinha(abertas);
    const esperando = new Map<string, Set<string>>();
    const anotar = (g: string | null | undefined, prestadorId: string) => { if (g) esperando.set(g, (esperando.get(g) ?? new Set()).add(prestadorId)); };
    // Convite individual cobre só a vaga dele, e o do lote, qualquer vaga livre do grupo que sobrar (proposta C, P2 do Astra).
    const comIndividual = new Set((o.individuais ?? []).filter(i => i.convite).map(i => i.vagaId));
    for (const c of chamadas) for (const x of c.convites) if (x.estado === 'ABERTA' && !x.escaladaDireto) anotar(grupoDaChamada(c, grupos), x.prestadorId);
    const livresPorGrupo = new Map<string, number>();
    for (const v of abertas) if (!v.titular && !comIndividual.has(v.id)) livresPorGrupo.set(grupos.get(v.id)!, (livresPorGrupo.get(grupos.get(v.id)!) ?? 0) + 1);
    let vazios = 0;
    for (const [g, n] of livresPorGrupo) vazios += Math.max(0, n - (esperando.get(g)?.size ?? 0));
    const turnos = new Map<string, TurnoDaLinha>();
    for (const v of abertas) {
      if (v.titular || v.revisar) continue;
      const k = chaveDoTurno(v), t = turnos.get(k);
      if (t) { t.livres++; t.ancoras.push(v.id); t.livresIds.push(v.id); }
      else turnos.set(k, { chave: k, ancoraId: v.id, ancoras: [v.id], livresIds: [v.id], inicio: v.inicio, fim: v.fim, tarefas: v.tarefas.trim(), livres: 1, guardadas: 0 });
    }
    for (const v of abertas) if (v.titular && !v.revisar) turnos.get(chaveDoTurno(v))?.ancoras.push(v.id);
    // "Já combinei com ela" usa todas as vagas livres (r14, P2 do Astra): a beneficiária da reabertura pode ser escalada na vaga guardada.
    const turnosEscala = [...turnos.values()].map(t => ({ ...t, ancoras: [...t.ancoras], livresIds: [...t.livresIds] }));
    // Vaga guardada para uma reabertura da espera não é anunciada (r13, P2 do Astra). O servidor repete a mesma contagem em
    // todas as chamadas do grupo: vale uma vez por grupo. Turno sem lugar sobrando sai da lista (motivoSemTurno explica).
    for (const [k, t] of turnos) {
      const guardadas = Math.max(0, ...chamadas.filter(c => grupoDaChamada(c, grupos) === k).map(c => c.aguardandoResposta));
      t.guardadas = Math.min(t.livres, guardadas);
      t.livres -= t.guardadas;
      if (t.livres <= 0) turnos.delete(k);
    }
    const r = (o.regra ?? []).find(f => f.chave === chave && !f.soNaFesta);
    const avisoDaRegra = r && r.exigidas !== abertas.length ? `A regra do pacote pede ${r.exigidas} para esta festa.` : null;
    return { funcao: abertas[0].funcao, chave, abertas: abertas.length, confirmados, faltam, aguardando, vazios,
      pessoas, vagas: abertas, turnos: [...turnos.values()], turnosEscala, chamadas, avisoDaRegra };
  });
}

/** "3 de 5" e o texto curto ao lado ("faltam 2", "completa"). */
export function contagemDaLinha(l: Pick<LinhaDaFuncao, 'confirmados' | 'abertas' | 'faltam'>) {
  return { conta: `${l.confirmados} de ${l.abertas}`, falta: l.faltam <= 0 ? 'completa' : l.faltam === 1 ? 'falta 1' : `faltam ${l.faltam}` };
}

/**
 * Quem a linha ainda não pode chamar no turno da âncora: titular numa vaga do mesmo grupo ou com convite vivo (aguardando ou
 * na espera) nele, como o servidor confere (r12, P2 do Astra: titular de manhã pode ser chamada para a tarde). Sem âncora,
 * a função inteira. Também fica de fora quem já é titular desta função num turno que se sobrepõe ao da âncora (teste em
 * staging, 23/12/2026): o servidor só avisaria o conflito. Vaga com turno a revisar não conta, porque o horário dela pode
 * estar velho.
 */
export function bloqueadosDaLinha(l: Pick<LinhaDaFuncao, 'vagas' | 'chamadas'>, individuais?: readonly ConviteIndividual[] | null, ancoraId?: string | null, soTitulares = false) {
  const grupos = gruposDaLinha(l.vagas);
  const alvo = ancoraId ? grupos.get(ancoraId) ?? null : null;
  const noAlvo = (g: string | null | undefined) => !!g && (alvo === null || g === alvo);
  const ancora = ancoraId ? l.vagas.find(v => v.id === ancoraId) ?? null : null;
  const b = new Set<string>();
  for (const v of l.vagas) if (v.titular && (noAlvo(grupos.get(v.id)) || (ancora && !v.revisar && turnosSeSobrepoem(v, ancora)))) b.add(v.titular.prestadorId);
  // "Já combinei com ela" escala direto: o designar aceita quem tem convite e encerra o convite (r13, P2 do Astra).
  if (soTitulares) return b;
  for (const i of individuais ?? []) if (i.convite && noAlvo(grupos.get(i.vagaId))) b.add(i.convite.prestadorId);
  for (const c of l.chamadas) {
    if (!noAlvo(grupoDaChamada(c, grupos))) continue;
    for (const x of c.convites) if ((x.estado === 'ABERTA' || x.estado === 'ESPERA') && !x.escaladaDireto) b.add(x.prestadorId);
  }
  return b;
}

/** Por que a linha não tem turno para chamar: vaga livre guardada para uma reabertura, livres com o turno a revisar, ou todas com titular. */
export function motivoSemTurno(l: Pick<LinhaDaFuncao, 'vagas'>) {
  if (l.vagas.some(v => !v.titular && !v.revisar)) return MSG_VAGA_GUARDADA;
  return l.vagas.some(v => !v.titular && v.revisar) ? MSG_TURNO_A_REVISAR : MSG_SEM_TURNO_LIVRE;
}

/**
 * Vaga do turno mandada no chamar_pessoas (r13, P2 do Astra): a primeira cuja lista de reservas comporta as pessoas novas, no
 * limite de 50 por vaga do servidor. Null quando nenhuma cabe.
 */
export function ancoraQueCabe(t: Pick<TurnoDaLinha, 'ancoras'>, individuais: readonly ConviteIndividual[] | null | undefined, pessoas: readonly string[]) {
  for (const id of t.ancoras) {
    const reservas = (individuais ?? []).find(i => i.vagaId === id)?.reservas ?? [];
    const novas = pessoas.filter(p => !reservas.some(r => r.prestadorId === p)).length;
    if (reservas.length + novas <= LIMITE_RESERVAS) return id;
  }
  return null;
}

/**
 * Vaga livre do turno para "Já combinei com ela" (r14, P2 do Astra): a do convite individual da própria pessoa, se houver; senão
 * uma sem convite individual de outra pessoa (o designar revogaria esse convite); na falta, a primeira livre.
 */
export function vagaDaEscala(t: Pick<TurnoDaLinha, 'livresIds'>, individuais: readonly ConviteIndividual[] | null | undefined, prestadorId: string) {
  const convite = (id: string) => (individuais ?? []).find(i => i.vagaId === id)?.convite ?? null;
  return t.livresIds.find(id => convite(id)?.prestadorId === prestadorId) ?? t.livresIds.find(id => !convite(id)) ?? t.livresIds[0] ?? null;
}

/**
 * Vagas que o "+1 vaga" pode copiar, uma por cópia diferente: turno, tarefas e valor, que o mais_vagas copia (r13 e r14, P2 do
 * Astra). Sem as de turno a revisar (o servidor recusa). Para quem não vê valores a vaga chega sem valor e as cópias se juntam.
 */
export function origensParaCopiar<V extends VagaDaLinha>(l: Pick<LinhaDaFuncao<V>, 'vagas'>): V[] {
  const vistos = new Set<string>();
  const chave = (v: V) => `${chaveDoTurno(v)}|${(v as { valorCentavos?: number | null }).valorCentavos ?? ''}`;
  return l.vagas.filter(v => !v.revisar && !vistos.has(chave(v)) && !!vistos.add(chave(v)));
}

/** A primeira origem do "+1 vaga" (a única, quando a função tem um turno só). */
export function vagaParaCopiar<V extends VagaDaLinha>(l: Pick<LinhaDaFuncao<V>, 'vagas'>): V | null {
  return origensParaCopiar(l)[0] ?? null;
}

export type ProfissionalDaTela = { id: string; nome: string; telefone: string | null; funcoes: string[]; ativo: boolean; tipo?: string };
export type Candidato = { id: string; nome: string; telefone: string | null; funcoes: string[] };
export type CandidatosDaChamada = { dataUltima: string | null; ultima: Candidato[]; daFuncao: Candidato[]; outras: Candidato[] };

/** Candidatos da função, em três grupos sem repetição. Quem só aparece na última festa (fora da lista carregada) vem sem telefone. */
export function candidatosDaChamada(funcao: string, prestadores: readonly ProfissionalDaTela[], ultimaFesta: UltimaFesta, bloqueados: ReadonlySet<string>): CandidatosDaChamada {
  const chave = normalizarChave(funcao);
  const vistos = new Set<string>(bloqueados);
  const cadastro = new Map(prestadores.map(p => [p.id, p] as const));
  const comoCandidato = (p: ProfissionalDaTela): Candidato => ({ id: p.id, nome: p.nome, telefone: p.telefone, funcoes: p.funcoes });
  const porNome = (a: Candidato, b: Candidato) => a.nome.localeCompare(b.nome, 'pt-BR');
  const ultima: Candidato[] = [];
  for (const f of ultimaFesta?.porFuncao ?? []) {
    if (normalizarChave(f.funcao) !== chave) continue;
    for (const x of f.pessoas) {
      const p = cadastro.get(x.prestadorId);
      if (vistos.has(x.prestadorId) || (p && !p.ativo)) continue;
      vistos.add(x.prestadorId);
      ultima.push(p ? comoCandidato(p) : { id: x.prestadorId, nome: x.nome, telefone: null, funcoes: [funcao] });
    }
  }
  const ativos = prestadores.filter(p => p.ativo && !vistos.has(p.id));
  const temFuncao = (p: ProfissionalDaTela) => p.funcoes.some(f => normalizarChave(f) === chave);
  return {
    dataUltima: ultima.length && ultimaFesta ? ultimaFesta.data : null,
    ultima: ultima.sort(porNome),
    daFuncao: ativos.filter(temFuncao).map(comoCandidato).sort(porNome),
    outras: ativos.filter(p => !temFuncao(p)).map(comoCandidato).sort(porNome),
  };
}

/** Filtro da busca do painel: nome, função ou telefone, sem diferença de acento nem de maiúsculas. */
export function combinaBusca(c: Candidato, busca: string) {
  const tira = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
  const q = tira(busca.trim());
  if (!q) return true;
  // Telefone só quando a busca parece telefone (r12, P3 do Astra: "Ana 2" achava quem tem 2 no número).
  const pareceTelefone = /^[\d\s().+-]+$/.test(q) && /\d/.test(q);
  return tira(c.nome).includes(q) || c.funcoes.some(f => tira(f).includes(q)) || (pareceTelefone && (c.telefone ?? '').replace(/\D/g, '').includes(q.replace(/\D/g, '')));
}

/**
 * Conflitos por pessoa, lidos dos avisos que o servidor devolveu na chamada ("Nome completo: mensagem"). Serve só para marcar a
 * pessoa no painel; a decisão continua no "Salvar mesmo assim" dos avisos, que mostra todos. Nome de mais de um candidato
 * (homônimos) não marca ninguém (r12, P2 do Astra): o aviso fica só na lista geral.
 */
export function conflitosPorPessoa(avisos: ReadonlyArray<{ tipo?: string; mensagem: string }>, candidatos: ReadonlyArray<{ id: string; nome: string }>, unica?: string | null) {
  const porNome = new Map<string, string[]>();
  for (const c of candidatos) porNome.set(c.nome, [...(porNome.get(c.nome) ?? []), c.id]);
  const nomes = [...porNome.keys()].sort((x, y) => y.length - x.length);
  const mapa = new Map<string, string[]>();
  for (const a of avisos) {
    const nome = nomes.find(n => a.mensagem.startsWith(`${n}: `));
    // Escala direta (r14, P3 do Astra): o designar não põe o nome no aviso; o conflito é da única pessoa enviada.
    if (!nome && unica && a.tipo === 'CONFLITO') { mapa.set(unica, [...(mapa.get(unica) ?? []), a.mensagem]); continue; }
    const ids = nome ? porNome.get(nome)! : [];
    if (ids.length !== 1) continue;
    mapa.set(ids[0], [...(mapa.get(ids[0]) ?? []), a.mensagem.slice(nome!.length + 2)]);
  }
  return mapa;
}

/** Chave de comparação de nomes: sem acento, sem maiúsculas e com um espaço só entre as palavras (r13, P2 do Astra). */
const semAcento = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR').replace(/\s+/g, ' ').trim();

/**
 * Nomes da mensagem do grupo: o primeiro nome; quem repete o primeiro nome com outra pessoa da lista vai com o nome completo do
 * cadastro (r12, P2 do Astra). Se ainda assim repetir, `ambiguo`: a tela manda uma mensagem por pessoa.
 */
export function nomesDoGrupo(itens: ReadonlyArray<{ prestadorId: string; nome: string }>, completo: (prestadorId: string) => string | null | undefined) {
  const primeiro = (n: string) => n.trim().split(/\s+/)[0] ?? '';
  const conta = new Map<string, number>();
  for (const it of itens) conta.set(semAcento(primeiro(it.nome)), (conta.get(semAcento(primeiro(it.nome))) ?? 0) + 1);
  // Primeiro nome repetido sem o nome completo no cadastro carregado (r14, P2 do Astra): não libera a mensagem do grupo.
  let faltaCompleto = false;
  const nomes = itens.map(it => {
    if ((conta.get(semAcento(primeiro(it.nome))) ?? 0) <= 1) return primeiro(it.nome) || it.nome.trim();
    const c = completo(it.prestadorId)?.trim();
    if (!c) faltaCompleto = true;
    return c || it.nome.trim();
  });
  const ambiguo = faltaCompleto || new Set(nomes.map(semAcento)).size !== nomes.length;
  return { nomes, ambiguo };
}

/** Turno em texto curto para as mensagens ("dia 09/01, das 15:00 às 20:00"). */
function turnoDaMensagem(inicio: string, fim: string) {
  const i = diaEHora(inicio), f = diaEHora(fim);
  const [dia, hIni] = i.split(' às '), hFim = f.split(' às ')[1] ?? f;
  return `no dia ${dia}, das ${hIni ?? ''} às ${hFim}`;
}

/**
 * Mensagem única para o grupo do WhatsApp: cada pessoa com o primeiro nome e o link pessoal dela (o link é de quem foi chamado;
 * quem aceitar primeiro fica com o lugar). Sem valores: o valor aparece só quando a pessoa abre o próprio link.
 */
export function mensagemDoGrupo(m: { buffet: string; funcao: string; inicio: string; fim: string; prazo: string; lugares: number; pessoas: ReadonlyArray<{ nome: string; link: string }> }) {
  const quem = m.buffet.trim() ? `${m.buffet.trim()} precisa de` : 'Precisamos de';
  const linhas = m.pessoas.map(p => `${p.nome}: ${p.link}`);
  // `lugares` é o de agora, não o da hora da chamada: sem lugar livre, a mensagem não pode prometer vaga.
  if (m.lugares <= 0) return `Olá, pessoal! ${m.buffet.trim() ? `Em ${m.buffet.trim()}, as` : 'As'} vagas de ${m.funcao} ${turnoDaMensagem(m.inicio, m.fim)} já foram preenchidas, mas há lista de espera. `
    + `Cada um tem o seu link: abra o seu, veja os detalhes e responda até ${diaEHora(m.prazo)}. Quem aceitar entra na lista de espera.\n\n${linhas.join('\n')}`;
  return `Olá, pessoal! ${quem} ${plural(m.lugares, 'pessoa', 'pessoas')} para trabalhar como ${m.funcao} ${turnoDaMensagem(m.inicio, m.fim)}. Cada um tem o seu link: abra o seu, veja os detalhes e responda até ${diaEHora(m.prazo)}. `
    + `Quem aceitar primeiro fica com o lugar; depois de completo, quem aceitar entra na lista de espera.\n\n${linhas.join('\n')}`;
}

/** Lembrete para quem ainda não respondeu: sem link e sem afirmar que ele foi mandado, porque o sistema não sabe. */
export function mensagemDeLembrete(m: { nome: string; buffet: string; funcao: string; inicio: string; fim: string; prazo: string }) {
  const quem = m.buffet.trim() ? `${m.buffet.trim()} lembra` : 'Lembrete';
  return `Olá, ${m.nome}! ${quem}: falta você responder o convite para trabalhar como ${m.funcao} ${turnoDaMensagem(m.inicio, m.fim)}. `
    + `Responda pelo link do convite até ${diaEHora(m.prazo)}. Se não encontrar o link, avise por aqui.`;
}

/** Quem ainda não respondeu: `ancoraId` é a vaga do gerar_link; `inicio`/`fim`, o turno do convite (para o lembrete). */
export type Pendente = { ofertaId: string; prestadorId: string; nome: string; telefone: string | null; prazo: string; linkAbertoEm: string | null; individual: boolean;
  ancoraId: string; inicio: string; fim: string };

/**
 * Quem ainda não respondeu na linha: convites abertos das chamadas (sem escala direta) e os convites individuais abertos nas
 * vagas da função, de antes da B2 (r12, P2 do Astra: contavam como aguardando sem aparecer aqui).
 */
export function semResposta(l: Pick<LinhaDaFuncao, 'chamadas' | 'vagas'>, individuais?: readonly ConviteIndividual[] | null): Pendente[] {
  const porId = new Map(l.vagas.map(v => [v.id, v] as const));
  const turno = (...ids: string[]) => ids.map(x => porId.get(x)).find(Boolean) ?? l.vagas[0];
  const daChamada = l.chamadas.flatMap(c => c.convites.filter(x => x.estado === 'ABERTA' && !x.escaladaDireto).map((x): Pendente => {
    const v = turno(c.vagaId, ...c.vagas);
    return { ofertaId: x.ofertaId, prestadorId: x.prestadorId, nome: x.nome, telefone: x.telefone, prazo: x.prazo, linkAbertoEm: x.linkAbertoEm, individual: false,
      ancoraId: c.vagaId, inicio: v?.inicio ?? '', fim: v?.fim ?? '' };
  }));
  const individual = (individuais ?? []).flatMap((i): Pendente[] => {
    const v = porId.get(i.vagaId);
    return i.convite && v ? [{ ofertaId: i.convite.id, prestadorId: i.convite.prestadorId, nome: i.convite.nome, telefone: i.convite.telefone ?? null, prazo: i.convite.prazo, linkAbertoEm: i.convite.linkAbertoEm ?? null,
      individual: true, ancoraId: i.vagaId, inicio: v.inicio, fim: v.fim }] : [];
  });
  return [...daChamada, ...individual];
}

/**
 * Resumo do topo com a tela por função (proposta C): conta também os convites de "Chamar pessoas", que a leitura por vaga não traz.
 * Quem foi chamada em mais de uma função ou turno conta uma vez.
 */
export function resumoDasLinhas(linhas: readonly LinhaDaFuncao[], individuais?: readonly ConviteIndividual[] | null): ResumoDaEquipe {
  const soma = (f: (l: LinhaDaFuncao) => number) => linhas.reduce((t, l) => t + f(l), 0);
  return { total: soma(l => l.abertas), confirmados: soma(l => l.confirmados), semNinguem: soma(l => l.vazios),
    aguardando: new Set(linhas.flatMap(l => semResposta(l, individuais).map(p => p.prestadorId))).size };
}

/** Fila de envio guardada só na memória da tela: um convite por pessoa, com o link pessoal (nunca persistido). */
/** `segredo` nulo: o link deixou de valer, ou pode ter deixado, e a pessoa continua na lista até ter um novo. */
export type ItemDaFila = { ofertaId: string; prestadorId: string; nome: string; segredo: string | null };
export type FilaDeEnvio = { chamadaId: string; vagaId: string; funcao: string; inicio: string; fim: string; prazo: string; lugares: number; itens: ItemDaFila[] };

/**
 * Link novo de um convite que ainda está na lista de mensagens: o anterior deixou de valer, então a lista passa a usar o novo.
 * Com outro prazo (convite reaberto) a mensagem da lista ficaria errada: o item sai, e a mensagem fica só na linha da pessoa.
 */
export function trocarLinkNasFilas(filas: readonly FilaDeEnvio[], novo: { ofertaId: string; segredo: string; prazo: string }): FilaDeEnvio[] {
  return filas.flatMap(f => {
    if (!f.itens.some(i => i.ofertaId === novo.ofertaId)) return [f];
    const mesmoPrazo = !novo.prazo || Date.parse(novo.prazo) === Date.parse(f.prazo);
    const itens = mesmoPrazo ? f.itens.map(i => (i.ofertaId === novo.ofertaId ? { ...i, segredo: novo.segredo } : i)) : f.itens.filter(i => i.ofertaId !== novo.ofertaId);
    return itens.length ? [{ ...f, itens }] : [];
  });
}

/** Apaga da memória o link que deixou de valer, ou pode ter deixado. Ele não volta sozinho: só um link novo completa o item. */
export function apagarLinkNasFilas(filas: readonly FilaDeEnvio[], perdeu: (ofertaId: string) => boolean): FilaDeEnvio[] {
  return filas.map(f => (f.itens.some(i => i.segredo && perdeu(i.ofertaId)) ? { ...f, itens: f.itens.map(i => (perdeu(i.ofertaId) ? { ...i, segredo: null } : i)) } : f));
}

/** Lê a resposta do chamar_pessoas. Sem segredo (repetição), devolve `repetida` e nenhum item: os links não voltam. */
export function filaDaResposta(d: unknown, ctx: { funcao: string; inicio: string; fim: string; lugares: number }): { fila: FilaDeEnvio | null; repetida: boolean } {
  const x = d as { chamadaId?: unknown; vagaId?: unknown; prazo?: unknown; convites?: unknown } | null;
  if (!x || typeof x.chamadaId !== 'string' || typeof x.vagaId !== 'string' || !Array.isArray(x.convites)) return { fila: null, repetida: false };
  const itens: ItemDaFila[] = [];
  for (const c of x.convites as Array<Record<string, unknown>>) {
    if (typeof c.ofertaId === 'string' && typeof c.prestadorId === 'string' && typeof c.segredo === 'string')
      itens.push({ ofertaId: c.ofertaId, prestadorId: c.prestadorId, nome: typeof c.nome === 'string' ? c.nome : '', segredo: c.segredo });
  }
  if (!itens.length) return { fila: null, repetida: true };
  return { fila: { chamadaId: x.chamadaId, vagaId: x.vagaId, funcao: ctx.funcao, inicio: ctx.inicio, fim: ctx.fim, prazo: String(x.prazo ?? ''), lugares: ctx.lugares, itens }, repetida: false };
}

/**
 * Emissão mais nova que a do link guardado: outra aba ou outra pessoa gerou outro link, e o desta tela parou de funcionar.
 * `minhas`: a emissão esperada de cada link que esta tela recebeu. Leitura mais antiga que o link (emissão menor) não apaga nada.
 */
export function linksSuperados(minhas: Readonly<Record<string, number>>, lidos: ReadonlyArray<{ ofertaId: string; emissoes: number }>): string[] {
  return lidos.filter(x => minhas[x.ofertaId] !== undefined && x.emissoes > minhas[x.ofertaId]).map(x => x.ofertaId);
}

/** Marca curta de um texto copiado (FNV-1a em duas metades): reconhece a mudança sem guardar outra cópia dos links. */
export function marcaDoTexto(t: string) {
  let a = 0x811c9dc5, b = 0x1000193;
  for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x85ebca6b); }
  return `${t.length}-${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`;
}
