/**
 * Equipe da festa, tela A (21/12/2026): regras puras da tela, sem banco e sem React.
 *
 * "Chamar pelo WhatsApp" junta, num formulário só, três comandos que já existem no servidor, nesta ordem:
 *   adicionar_reserva (se a pessoa ainda não é reserva) → aprovar_reserva (se não há aprovação válida para o valor e a
 *   compensação informados) → criar_oferta.
 * Não há transação nova: cada passo é um comando com a própria chave de repetição. Depois de cada passo a tela recarrega a
 * equipe e pergunta aqui qual é o próximo, com o que o servidor acabou de devolver (versão da lista, revisão da vaga e id da
 * aprovação). Se um passo falhar, a tela para; quem tocar de novo continua de onde parou, porque o próximo passo depende só
 * do estado lido.
 *
 * Quem não é da Gestão não aprova nem manda valor: cria o convite só quando a reserva já tem aprovação válida; senão põe a
 * pessoa na lista e a tela explica que a Gestão precisa aprovar o valor.
 */

export type ReservaDaChamada = {
  id: string; prestadorId: string; aprovacaoVale: boolean; aprovacao?: string | null;
  valorCentavos?: number | null; compensacaoCentavos?: number | null;
};
export type VagaDaChamada = { vagaId: string; revisao: number; lista: string; reservas: ReservaDaChamada[] };
/** O que a pessoa pediu no formulário. valorCentavos é null para quem não é da Gestão (não vê nem manda valor). */
export type PedidoChamada = { vagaId: string; prestadorId: string; nome: string; valorCentavos: number | null; compensacaoCentavos: number; prazoMinutos: number };
export type AcaoDaChamada = 'adicionar_reserva' | 'aprovar_reserva' | 'criar_oferta';
export type PassoDaChamada =
  | { tipo: 'ENVIAR'; acao: AcaoDaChamada; corpo: Record<string, unknown>; sucesso: string }
  /** Parada prevista (quem não é da Gestão): nada mais a enviar. */
  | { tipo: 'FIM'; mensagem: string }
  | { tipo: 'ERRO'; mensagem: string };

export const MSG_GESTAO_APROVA = 'A Gestão precisa aprovar o valor antes do convite.';
export const MSG_CHAMADA_MUDOU = 'A equipe mudou enquanto o convite era criado. Confira a vaga e toque em Chamar pelo WhatsApp de novo.';
/** Rodada 2 (P3-1): a tela que não recarregou está antiga e o próximo salvar seria recusado; a saída verdadeira é recarregar antes. */
export const MSG_CHAMADA_SEM_RECARGA = 'Não foi possível recarregar a equipe para continuar. O que já foi salvo não se repete. Toque em Recarregar a equipe e, depois, em Chamar pelo WhatsApp de novo.';
export const MSG_SEM_RECARGA = 'Não foi possível recarregar a equipe agora. Tente de novo em instantes.';
export const ACOES_DA_CHAMADA: readonly AcaoDaChamada[] = ['adicionar_reserva', 'aprovar_reserva', 'criar_oferta'];

/** A aprovação que existe serve para este pedido? Para a Gestão, só se o valor e a compensação forem os informados. */
export function aprovacaoServe(r: ReservaDaChamada, p: PedidoChamada, gestao: boolean) {
  if (!r.aprovacaoVale || !r.aprovacao) return false;
  if (!gestao) return true;
  return (r.valorCentavos ?? null) === p.valorCentavos && (r.compensacaoCentavos ?? 0) === p.compensacaoCentavos;
}

/**
 * Próximo passo da chamada, pelo estado que a tela acabou de ler. `feitos` são os passos já enviados nesta chamada: um
 * passo nunca se repete (se o estado lido não mudou como esperado, a tela para em vez de insistir).
 */
export function proximoPassoDaChamada(p: PedidoChamada, v: VagaDaChamada, o: { gestao: boolean; feitos: readonly AcaoDaChamada[] }): PassoDaChamada {
  const mudou: PassoDaChamada = { tipo: 'ERRO', mensagem: MSG_CHAMADA_MUDOU };
  const r = v.reservas.find(x => x.prestadorId === p.prestadorId);
  if (!r) {
    if (o.feitos.includes('adicionar_reserva')) return mudou;
    return { tipo: 'ENVIAR', acao: 'adicionar_reserva', corpo: { acao: 'adicionar_reserva', revisao: v.revisao, lista: v.lista, prestadorId: p.prestadorId }, sucesso: `${p.nome} entrou na lista de reservas.` };
  }
  if (!aprovacaoServe(r, p, o.gestao)) {
    if (!o.gestao) {
      return o.feitos.includes('adicionar_reserva')
        ? { tipo: 'FIM', mensagem: `${p.nome} entrou na lista de reservas. ${MSG_GESTAO_APROVA}` }
        : { tipo: 'ERRO', mensagem: `${p.nome} já está na lista de reservas. ${MSG_GESTAO_APROVA}` };
    }
    if (o.feitos.includes('aprovar_reserva')) return mudou;
    if (p.valorCentavos === null) return { tipo: 'ERRO', mensagem: 'Informe o valor.' };
    return { tipo: 'ENVIAR', acao: 'aprovar_reserva', corpo: { acao: 'aprovar_reserva', revisao: v.revisao, lista: v.lista, reservaId: r.id, valorCentavos: p.valorCentavos, compensacaoCentavos: p.compensacaoCentavos },
      sucesso: `Valor de ${p.nome} aprovado.` };
  }
  if (o.feitos.includes('criar_oferta')) return mudou;
  // A Gestão manda o valor e a compensação para o servidor conferir com o aprovado (guarda que já existe no criar_oferta).
  const conferir = o.gestao && p.valorCentavos !== null ? { valorCentavos: p.valorCentavos, compensacaoCentavos: p.compensacaoCentavos } : {};
  return { tipo: 'ENVIAR', acao: 'criar_oferta', corpo: { acao: 'criar_oferta', revisao: v.revisao, reservaId: r.id, aprovacao: r.aprovacao ?? '', prazoMinutos: p.prazoMinutos, ...conferir },
    sucesso: `Convite criado para ${p.nome}. Copie a mensagem ou abra no WhatsApp para enviar.` };
}

export type ResumoDaEquipe = { total: number; confirmados: number; aguardando: number; semNinguem: number };

/**
 * Resumo de relance do topo: das vagas abertas (não encerradas), quantas têm titular (por aceite ou escalado direto),
 * quantas têm convite aguardando resposta e quantas estão sem ninguém. Só com o que a tela já leu.
 */
export function resumoDaEquipe(vagas: ReadonlyArray<{ id: string; encerrada: boolean; titular: unknown | null }>, convites: ReadonlyArray<{ vagaId: string; convite: unknown | null }> | null | undefined): ResumoDaEquipe {
  const abertas = vagas.filter(v => !v.encerrada);
  const comConvite = new Set((convites ?? []).filter(c => c.convite).map(c => c.vagaId));
  const confirmados = abertas.filter(v => v.titular).length;
  const aguardando = abertas.filter(v => !v.titular && comConvite.has(v.id)).length;
  return { total: abertas.length, confirmados, aguardando, semNinguem: abertas.length - confirmados - aguardando };
}

/**
 * Frase do topo (proposta C): "2 de 10 vagas preenchidas · faltam 8". Fala de vagas da festa, e não de pessoas: "Faltam 8 de 10
 * pessoas" foi lido por Felipe como gente do cadastro (28/12/2026).
 */
export function fraseDoTopo(r: Pick<ResumoDaEquipe, 'total' | 'confirmados'>) {
  const faltam = r.total - r.confirmados;
  if (faltam <= 0) return `Equipe completa: ${r.total} ${r.total === 1 ? 'vaga preenchida' : 'vagas preenchidas'}`;
  return `${r.confirmados} de ${r.total} ${r.total === 1 ? 'vaga preenchida' : 'vagas preenchidas'} · ${faltam === 1 ? 'falta' : 'faltam'} ${faltam}`;
}

/** De onde vem o número de vagas: quantas pessoas a regra do pacote pede. Só com a regra lida e pedindo alguém. */
export function origemDasVagas(s: { ok: true; convidados: number | null; funcoes: ReadonlyArray<{ exigidas: number; soNaFesta?: boolean }> } | { ok: false } | null | undefined) {
  if (!s?.ok || s.convidados === null) return null;
  const n = s.funcoes.reduce((t, x) => t + (x.soNaFesta ? 0 : x.exigidas), 0);
  return n > 0 ? `A regra do pacote pede ${n} ${n === 1 ? 'pessoa' : 'pessoas'} para ${s.convidados} ${s.convidados === 1 ? 'convidado' : 'convidados'}.` : null;
}

/** O que vem depois da frase, só quando existe: quem ainda não respondeu e, nesse caso, quantas vagas continuam sem ninguém chamado. */
export function detalhesDoTopo(r: ResumoDaEquipe) {
  if (r.aguardando <= 0) return [];
  return [`${r.aguardando} aguardando resposta`, ...(r.semNinguem > 0 ? [r.semNinguem === 1 ? '1 vaga sem ninguém chamado' : `${r.semNinguem} vagas sem ninguém chamado`] : [])];
}

/** Pendências que só aparecem quando existem: "1 turno a revisar", "2 conflitos de horário", "1 valor a confirmar". */
export function pendenciasDoResumo(p: { aRevisar: number; conflitos: number; aConfirmar?: number }) {
  const itens: string[] = [];
  if (p.aRevisar > 0) itens.push(p.aRevisar === 1 ? '1 turno a revisar' : `${p.aRevisar} turnos a revisar`);
  if (p.conflitos > 0) itens.push(p.conflitos === 1 ? '1 conflito de horário' : `${p.conflitos} conflitos de horário`);
  if (p.aConfirmar !== undefined && p.aConfirmar > 0) itens.push(p.aConfirmar === 1 ? '1 valor a confirmar' : `${p.aConfirmar} valores a confirmar`);
  return itens;
}
