import { normalizarChave } from './regra-calculo.ts';
import { diaEHora } from './convites-mensagem.ts';

/**
 * Equipe da festa, tela B2 (22/12/2026): chamada em lote vista por função. Regras puras da tela, sem banco e sem React.
 *
 * - Uma linha por função com vaga aberta: "Garçom 3 de 5" (titulares nas vagas abertas de 5 vagas abertas). A regra do pacote
 *   só aparece como aviso, nunca como denominador.
 * - Etiquetas por pessoa, uma por pessoa e pela situação mais forte: confirmou (titular) > aguardando resposta (convite aberto)
 *   > lista de espera > recusou ou o prazo venceu. O que sobra das vagas abertas sem ninguém aparece como "lugar vazio".
 * - Turnos: as vagas livres da função (sem titular e sem turno a revisar) agrupadas pelos termos que o servidor compara
 *   (início, fim e tarefas). Cada grupo tem uma âncora: a vaga mandada no chamar_pessoas.
 * - Candidatos: primeiro quem trabalhou nesta função na última festa, depois os profissionais do buffet com a função no
 *   cadastro e, recolhidos, os de outras funções. Fica de fora quem está inativo, já é titular na função ou já tem convite vivo
 *   (aguardando ou na espera) nas vagas da função: o servidor recusaria.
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
export type ConviteIndividual = { vagaId: string; convite: { id: string; prestadorId: string; nome: string; prazo: string } | null };
export type FuncaoDaRegra = { chave: string; rotulo: string; exigidas: number; soNaFesta?: boolean };

export type SituacaoEtiqueta = 'ok' | 'esp' | 'espera' | 'nao';
export type Etiqueta = { prestadorId: string; nome: string; situacao: SituacaoEtiqueta; texto: string };
export type TurnoDaLinha = { chave: string; ancoraId: string; inicio: string; fim: string; tarefas: string; livres: number };
export type LinhaDaFuncao<V extends VagaDaLinha = VagaDaLinha> = {
  funcao: string; chave: string; abertas: number; confirmados: number; faltam: number; aguardando: number; vazios: number;
  pessoas: Etiqueta[]; vagas: V[]; turnos: TurnoDaLinha[]; chamadas: ChamadaDaTela[]; avisoDaRegra: string | null;
};

/** Pessoas por chamada: o mesmo limite do schema do chamar_pessoas (convites-schema.ts, max 20). */
export const LIMITE_PESSOAS = 20;
export const TEXTO_SITUACAO: Record<SituacaoEtiqueta, string> = { ok: 'confirmou', esp: 'aguardando resposta', espera: 'lista de espera', nao: 'recusou ou o prazo venceu' };
export const MSG_ESPERA_EXPLICA = 'Pode chamar mais gente que lugares: os primeiros que aceitarem ficam, os outros vão para a lista de espera.';
export const MSG_NAO_ENVIA = 'O iA.Fest não envia nada: você abre o WhatsApp ou copia a mensagem e manda do seu celular.';
export const MSG_REPETIDA_SEM_LINKS = 'A chamada já estava criada: os links não voltam. Em cada pessoa aguardando, toque em Gerar link novo para montar a mensagem.';
export const MSG_JA_COMBINEI_UMA = 'Já combinei com ela vale para uma pessoa por vez: marque só uma.';
export const MSG_SEM_TURNO_LIVRE = 'Todas as vagas abertas desta função já têm titular ou estão com o turno a revisar. Use +1 vaga para chamar mais gente.';
const PESO: Record<SituacaoEtiqueta, number> = { ok: 4, esp: 3, espera: 2, nao: 1 };

const plural = (n: number, um: string, varios: string) => (n === 1 ? `1 ${um}` : `${n} ${varios}`);
const chaveDoTurno = (v: Pick<VagaDaLinha, 'inicio' | 'fim' | 'tarefas'>) => `${v.inicio}|${v.fim}|${v.tarefas.trim()}`;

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
    const etiquetas = new Map<string, Etiqueta>();
    const marcar = (prestadorId: string, nome: string, situacao: SituacaoEtiqueta) => {
      const atual = etiquetas.get(prestadorId);
      if (!atual || PESO[situacao] > PESO[atual.situacao]) etiquetas.set(prestadorId, { prestadorId, nome, situacao, texto: TEXTO_SITUACAO[situacao] });
    };
    for (const v of abertas) if (v.titular) marcar(v.titular.prestadorId, v.titular.nome, 'ok');
    for (const i of o.individuais ?? []) if (ids.has(i.vagaId) && i.convite) marcar(i.convite.prestadorId, i.convite.nome, 'esp');
    for (const c of chamadas) for (const x of c.convites) {
      // Escalada direto depois do convite: a etiqueta vem da escala (titular), não do convite.
      if (x.escaladaDireto) continue;
      if (x.estado === 'ABERTA') marcar(x.prestadorId, x.nome, 'esp');
      else if (x.estado === 'ESPERA') marcar(x.prestadorId, x.nome, 'espera');
      else if (x.estado === 'RECUSADA' || x.estado === 'VENCIDA') marcar(x.prestadorId, x.nome, 'nao');
    }
    const pessoas = [...etiquetas.values()].sort((a, b) => PESO[b.situacao] - PESO[a.situacao] || a.nome.localeCompare(b.nome, 'pt-BR'));
    const confirmados = abertas.filter(v => v.titular).length;
    const aguardando = pessoas.filter(p => p.situacao === 'esp').length;
    const faltam = abertas.length - confirmados;
    const turnos = new Map<string, TurnoDaLinha>();
    for (const v of abertas) {
      if (v.titular || v.revisar) continue;
      const k = chaveDoTurno(v), t = turnos.get(k);
      if (t) t.livres++; else turnos.set(k, { chave: k, ancoraId: v.id, inicio: v.inicio, fim: v.fim, tarefas: v.tarefas.trim(), livres: 1 });
    }
    const r = (o.regra ?? []).find(f => f.chave === chave && !f.soNaFesta);
    const avisoDaRegra = r && r.exigidas !== abertas.length ? `A regra do pacote pede ${r.exigidas} para esta festa.` : null;
    return { funcao: abertas[0].funcao, chave, abertas: abertas.length, confirmados, faltam, aguardando, vazios: Math.max(0, faltam - aguardando),
      pessoas, vagas: abertas, turnos: [...turnos.values()], chamadas, avisoDaRegra };
  });
}

/** "3 de 5" e o texto curto ao lado ("faltam 2", "completa"). */
export function contagemDaLinha(l: Pick<LinhaDaFuncao, 'confirmados' | 'abertas' | 'faltam'>) {
  return { conta: `${l.confirmados} de ${l.abertas}`, falta: l.faltam <= 0 ? 'completa' : l.faltam === 1 ? 'falta 1' : `faltam ${l.faltam}` };
}

/** Quem a linha ainda não pode chamar: titular numa vaga aberta da função ou com convite vivo (aguardando ou na espera) nela. */
export function bloqueadosDaLinha(l: Pick<LinhaDaFuncao, 'vagas' | 'chamadas'>, individuais?: readonly ConviteIndividual[] | null) {
  const ids = new Set(l.vagas.map(v => v.id));
  const b = new Set<string>();
  for (const v of l.vagas) if (v.titular) b.add(v.titular.prestadorId);
  for (const i of individuais ?? []) if (ids.has(i.vagaId) && i.convite) b.add(i.convite.prestadorId);
  for (const c of l.chamadas) for (const x of c.convites) if ((x.estado === 'ABERTA' || x.estado === 'ESPERA') && !x.escaladaDireto) b.add(x.prestadorId);
  return b;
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
  return tira(c.nome).includes(q) || c.funcoes.some(f => tira(f).includes(q)) || (c.telefone ?? '').replace(/\D/g, '').includes(q.replace(/\D/g, '') || '\u0000');
}

/**
 * Conflitos por nome, lidos dos avisos que o servidor devolveu na chamada ("Nome: mensagem"). Serve só para marcar o nome no
 * painel; a decisão continua no "Salvar mesmo assim" dos avisos.
 */
export function conflitosPorNome(avisos: ReadonlyArray<{ mensagem: string }>, nomes: readonly string[]) {
  const mapa = new Map<string, string[]>();
  for (const a of avisos) {
    const nome = nomes.filter(n => a.mensagem.startsWith(`${n}: `)).sort((x, y) => y.length - x.length)[0];
    if (!nome) continue;
    mapa.set(nome, [...(mapa.get(nome) ?? []), a.mensagem.slice(nome.length + 2)]);
  }
  return mapa;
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
  const lugares = plural(Math.max(1, m.lugares), 'pessoa', 'pessoas');
  const linhas = m.pessoas.map(p => `${p.nome}: ${p.link}`);
  return `Olá, pessoal! ${quem} ${lugares} para trabalhar como ${m.funcao} ${turnoDaMensagem(m.inicio, m.fim)}. Cada um tem o seu link: abra o seu, veja os detalhes e responda até ${diaEHora(m.prazo)}. `
    + `Quem aceitar primeiro fica com o lugar; depois de completo, quem aceitar entra na lista de espera.\n\n${linhas.join('\n')}`;
}

/** Lembrete para quem ainda não respondeu: sem link (o link já foi mandado; se perdeu, "Gerar link novo"). */
export function mensagemDeLembrete(m: { nome: string; buffet: string; funcao: string; inicio: string; fim: string; prazo: string }) {
  const quem = m.buffet.trim() ? `${m.buffet.trim()} lembra` : 'Lembrete';
  return `Olá, ${m.nome}! ${quem}: falta você responder o convite para trabalhar como ${m.funcao} ${turnoDaMensagem(m.inicio, m.fim)}. `
    + `Use o link que mandamos antes e responda até ${diaEHora(m.prazo)}.`;
}

/** Quem ainda não respondeu nas chamadas da linha (convite aberto, sem escala direta). */
export function semResposta(l: Pick<LinhaDaFuncao, 'chamadas'>) {
  return l.chamadas.flatMap(c => c.convites.filter(x => x.estado === 'ABERTA' && !x.escaladaDireto).map(x => ({ ...x, chamadaId: c.chamadaId, ancoraId: c.vagaId })));
}

/** Fila de envio guardada só na memória da tela: um convite por pessoa, com o link pessoal (nunca persistido). */
export type ItemDaFila = { ofertaId: string; prestadorId: string; nome: string; segredo: string };
export type FilaDeEnvio = { chamadaId: string; vagaId: string; funcao: string; inicio: string; fim: string; prazo: string; lugares: number; itens: ItemDaFila[] };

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
