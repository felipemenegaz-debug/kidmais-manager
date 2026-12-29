// Lista da porta (F0 do plano "Conferência de convidados na entrada", 01/12/2026): só leitura, sem gravar nada.
// Junta as famílias ativas do convite (com ou sem resposta) e as respostas do link geral, por família e por contagem.
// Nunca recebe nem devolve nome de pessoa: a família é a unidade, como no DPA ("Nome da família, número de adultos e
// crianças e resposta de presença").
import type { Familia } from './familias-domain';

export type RespostaLida = { nome: string; presenca: boolean; adultos: number; criancas: number; familiaId: string | null;
  /** Só na porta com chegada (187): código estável derivado no servidor; a chave real da resposta nunca vai à tela. */
  codigo?: string };
export type SituacaoPorta = 'CONFIRMADA' | 'SEM_RESPOSTA' | 'NAO_VAI';
export type ItemPorta = { chave: string; nome: string; situacao: SituacaoPorta; adultos: number; criancas: number; linkIndividual: boolean };
export type TotaisPorta = {
  adultos: number; criancas: number; total: number; familiasConfirmadas: number;
  semResposta: number; previstosSemResposta: number; naoVao: number;
  contratados: number | null; diferenca: number | null;
};
export type ListaPorta = { itens: ItemPorta[]; totais: TotaisPorta };

const ordem = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });

/**
 * Famílias inativas ficam fora (como nos totais do editor). Família sem resposta mostra os previstos; quem confirmou
 * mostra o confirmado; "não vai" mostra zero. As respostas que pertencem a uma família já vêm na própria família.
 */
export function montarListaPorta(familias: Familia[], respostas: RespostaLida[], contratados: number | null): ListaPorta {
  const itens: ItemPorta[] = [];
  for (const f of familias) {
    if (!f.ativa) continue;
    const situacao: SituacaoPorta = f.presenca == null ? 'SEM_RESPOSTA' : f.presenca ? 'CONFIRMADA' : 'NAO_VAI';
    const adultos = situacao === 'CONFIRMADA' ? f.adultosConfirmados ?? 0 : situacao === 'SEM_RESPOSTA' ? f.adultos : 0;
    const criancas = situacao === 'CONFIRMADA' ? f.criancasConfirmadas ?? 0 : situacao === 'SEM_RESPOSTA' ? f.criancas : 0;
    itens.push({ chave: `f:${f.id}`, nome: f.nome, situacao, adultos, criancas, linkIndividual: true });
  }
  respostas.forEach((r, n) => {
    if (r.familiaId != null) return;
    itens.push({ chave: r.codigo ? `g:${r.codigo}` : `r:${n}`, nome: r.nome, situacao: r.presenca ? 'CONFIRMADA' : 'NAO_VAI', adultos: r.presenca ? r.adultos : 0, criancas: r.presenca ? r.criancas : 0, linkIndividual: false });
  });
  itens.sort((a, b) => ordem.compare(a.nome, b.nome) || a.chave.localeCompare(b.chave));
  const confirmadas = itens.filter(i => i.situacao === 'CONFIRMADA'), pendentes = itens.filter(i => i.situacao === 'SEM_RESPOSTA');
  const adultos = confirmadas.reduce((s, i) => s + i.adultos, 0), criancas = confirmadas.reduce((s, i) => s + i.criancas, 0);
  return {
    itens,
    totais: {
      adultos, criancas, total: adultos + criancas, familiasConfirmadas: confirmadas.length,
      semResposta: pendentes.length, previstosSemResposta: pendentes.reduce((s, i) => s + i.adultos + i.criancas, 0),
      naoVao: itens.filter(i => i.situacao === 'NAO_VAI').length,
      contratados, diferenca: contratados == null ? null : adultos + criancas - contratados,
    },
  };
}

/** Busca sem acento e sem diferença de maiúsculas, por pedaço do nome. */
export function normalizarBusca(texto: string) {
  return texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase('pt-BR').replace(/\s+/g, ' ').trim();
}
export type FiltroPorta = 'VEM' | 'TODAS' | SituacaoPorta;
export function filtrarPorta(itens: ItemPorta[], busca: string, filtro: FiltroPorta) {
  const alvo = normalizarBusca(busca);
  return itens.filter(i => (filtro === 'TODAS' || (filtro === 'VEM' ? i.situacao !== 'NAO_VAI' : i.situacao === filtro))
    && (!alvo || normalizarBusca(i.nome).includes(alvo)));
}
