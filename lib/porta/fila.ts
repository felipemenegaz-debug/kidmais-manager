/**
 * Fila da porta no aparelho (187, F1b): marcações feitas e ainda não enviadas. Guarda só código da família e números; o nome opcional de quem
 * veio sem convite fica na memória da página e nunca é gravado. Cada marcação tem a própria chave: duas abas não apagam uma a outra.
 */
import type { TipoChegada } from './domain.ts';

export type Motivo = 'CONTEI_ERRADO' | 'FAMILIA_ERRADA' | 'MARCACAO_REPETIDA';
type Convidados = { adultos: number; criancas: number; criancasGratis: number; babas: number; criancaGratisMeses: number | null };
export type Chegada =
  | ({ acao: 'marcar'; tipo: 'FAMILIA'; familiaId: string } & Convidados)
  | ({ acao: 'marcar'; tipo: 'LINK_GERAL'; codigo: string } & Convidados)
  | ({ acao: 'marcar'; tipo: 'SEM_CONVITE'; nome: string | null } & Convidados)
  | { acao: 'marcar'; tipo: 'CASA'; adultos: number; criancas: number; aniversariantes: number };
export type Desfazer = { acao: 'desfazer'; chegadaId: string; motivo: Motivo | null };
export type ComandoDaFila = Chegada | Desfazer;

/**
 * ESPERA: a enviar. ENVIADA: o servidor aceitou e a leitura seguinte ainda não chegou. IDADE: a idade de corte mudou, conferir as crianças.
 * MOTIVO: o desfazer precisa de motivo. RECUSADA: não entrou e outra tentativa não muda isso.
 */
export type SituacaoNaFila = 'ESPERA' | 'ENVIADA' | 'IDADE' | 'MOTIVO' | 'RECUSADA';
export type ItemDaFila = {
  id: string; aparelho: string;
  /** Hora do aparelho em que foi marcado; o servidor recebe só há quantos segundos foi. */
  em: number;
  comando: ComandoDaFila;
  situacao: SituacaoNaFila;
  /** Já saiu ao menos uma vez: o servidor pode ter gravado mesmo sem a resposta ter chegado. */
  tentada: boolean;
  erro: string | null;
  /** Sobe a cada correção da idade. Cada versão tem a própria chave: a aba que tira da lista a versão antiga não apaga a corrigida. */
  versao: number;
};

/** O mínimo do localStorage; `gravar` devolve false quando o navegador não guarda. */
export type Guarda = { chaves(): string[]; ler(chave: string): string | null; gravar(chave: string, valor: string): boolean; apagar(chave: string): void };

const PREFIXO = 'kidmais-porta:', CANCELADA = 'kidmais-porta-cancelada:';
export const CHAVE_DO_APARELHO = 'kidmais-porta-aparelho';
/** Marcação que ninguém mais consegue enviar (o servidor aceita até 48 horas) sai do aparelho depois disto. */
const ESQUECER_MS = 7 * 24 * 3600 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const chaveDaFila = (festaId: string, usuarioId: string, id: string, versao = 0) => `${PREFIXO}${festaId}:${usuarioId}:${id}${versao ? `:${versao}` : ''}`;

/** As versões guardadas de uma marcação, da mais nova para a mais antiga. */
function versoes(guarda: Guarda, festaId: string, usuarioId: string, id: string) {
  const base = chaveDaFila(festaId, usuarioId, id);
  return guarda.chaves().filter(c => c === base || c.startsWith(`${base}:`)).map(chave => ({ chave, versao: Number(chave.slice(base.length + 1)) || 0 })).sort((a, b) => b.versao - a.versao);
}
/** O que está guardado agora, na versão mais nova. */
export function lerGuardado(guarda: Guarda, festaId: string, usuarioId: string, id: string) {
  const v = versoes(guarda, festaId, usuarioId, id)[0], texto = v ? guarda.ler(v.chave) : null;
  return { texto, item: interpretarItem(texto) };
}
/** Apaga até a versão que esta aba conhece; a mais nova é de quem corrigiu. */
export function apagarAte(guarda: Guarda, festaId: string, usuarioId: string, id: string, versao: number) {
  for (const v of versoes(guarda, festaId, usuarioId, id)) if (v.versao <= versao) guarda.apagar(v.chave);
}

/** Marca de cancelamento: outra aba pode já ter começado a enviar a mesma marcação, e apagar só o item não a avisaria. Guarda a hora. */
export const chaveDaCancelada = (festaId: string, usuarioId: string, id: string) => `${CANCELADA}${festaId}:${usuarioId}:${id}`;

export function canceladas(guarda: Guarda, festaId: string, usuarioId: string) {
  const prefixo = chaveDaCancelada(festaId, usuarioId, '');
  return guarda.chaves().filter(c => c.startsWith(prefixo)).map(c => c.slice(prefixo.length));
}

/** Desfazer da mesma chegada já guardado, por esta aba ou por outra. */
export function desfazerGuardado(guarda: Guarda, festaId: string, usuarioId: string, chegadaId: string) {
  const prefixo = chaveDaFila(festaId, usuarioId, '');
  return guarda.chaves().filter(c => c.startsWith(prefixo)).map(c => interpretarItem(guarda.ler(c))).find(i => i?.comando.acao === 'desfazer' && i.comando.chegadaId === chegadaId) ?? null;
}

/** Pedido de desfazer nascido da marca de cancelamento: o id sai do id da chegada, e todas as abas criam o mesmo. */
export const idDoCancelamento = (chegadaId: string) => `${chegadaId.slice(0, 14)}8${chegadaId.slice(15)}`;

export function gravarItem(guarda: Guarda, festaId: string, usuarioId: string, i: ItemDaFila) {
  const comando = 'nome' in i.comando ? { ...i.comando, nome: null } : i.comando;
  const gravou = guarda.gravar(chaveDaFila(festaId, usuarioId, i.id, i.versao), JSON.stringify({ ...i, comando }));
  if (gravou && i.versao) apagarAte(guarda, festaId, usuarioId, i.id, i.versao - 1);
  return gravou;
}

export function interpretarItem(texto: string | null): ItemDaFila | null {
  try {
    const i = JSON.parse(texto ?? '') as ItemDaFila;
    const c = i.comando as { acao?: unknown; tipo?: unknown; chegadaId?: unknown };
    const comandoValido = (c.acao === 'marcar' && (['FAMILIA', 'LINK_GERAL', 'SEM_CONVITE', 'CASA'] satisfies TipoChegada[]).includes(c.tipo as TipoChegada)) || (c.acao === 'desfazer' && UUID.test(String(c.chegadaId)));
    if (!UUID.test(i.id) || !UUID.test(i.aparelho) || !Number.isFinite(i.em) || !comandoValido) return null;
    return { id: i.id, aparelho: i.aparelho, em: i.em, comando: i.comando, situacao: ['IDADE', 'MOTIVO', 'RECUSADA'].includes(i.situacao) ? i.situacao : 'ESPERA',
      tentada: i.tentada === true, erro: typeof i.erro === 'string' ? i.erro : null, versao: Number.isInteger(i.versao) && i.versao > 0 ? i.versao : 0 };
  } catch { return null; }
}

/** A fila desta pessoa nesta festa, e quantas marcações outra pessoa deixou aqui: só o login dela envia. */
export function lerFila(guarda: Guarda, festaId: string, usuarioId: string, agora: number) {
  const minhas = new Map<string, ItemDaFila>(), deOutra = new Set<string>();
  for (const chave of guarda.chaves()) {
    if (chave.startsWith(CANCELADA) && !(agora - Number(guarda.ler(chave)) <= ESQUECER_MS)) guarda.apagar(chave);
    if (!chave.startsWith(PREFIXO)) continue;
    const i = interpretarItem(guarda.ler(chave)), minha = chave.startsWith(`${PREFIXO}${festaId}:${usuarioId}:`);
    if (!i || (!minha && agora - i.em > ESQUECER_MS)) { guarda.apagar(chave); continue; }
    // A página pode fechar entre gravar a versão corrigida e apagar a antiga: vale a mais nova.
    if (minha) { if (i.versao >= (minhas.get(i.id)?.versao ?? 0)) minhas.set(i.id, i); }
    else if (chave.startsWith(`${PREFIXO}${festaId}:`) && i.situacao !== 'RECUSADA') deOutra.add(i.id);
  }
  return { itens: [...minhas.values()].sort((a, b) => a.em - b.em || (a.comando.acao === b.comando.acao ? 0 : a.comando.acao === 'marcar' ? -1 : 1)), deOutraPessoa: deOutra.size };
}

/** Identificador deste aparelho (aleatório, sem dado da pessoa): é o que separa "este aparelho" de "outro aparelho". */
export function idDoAparelho(guarda: Guarda, uuid: () => string) {
  const salvo = guarda.ler(CHAVE_DO_APARELHO);
  if (salvo && UUID.test(salvo)) return salvo;
  const novo = uuid();
  guarda.gravar(CHAVE_DO_APARELHO, novo);
  return novo;
}
