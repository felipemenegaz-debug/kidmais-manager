'use client';

import { useEffect, useState } from 'react';
import { adminFetch } from '@/lib/http/admin-fetch';

/**
 * Fechamento negociado (etapa 3): "Propostas desta data" no painel da data da Agenda, independente do pacote em foco.
 * Lê GET /api/admin/propostas-fechamento/da-data (rascunhos e emitidas da data, as vencidas como "Expirada", na unidade
 * vista). `unidadeId` é o escopo pedido: "" = todas, "PRINCIPAL" = a principal do regime, UUID = a unidade. A resposta
 * fica presa à chave data|escopo: troca rápida de data ou de unidade nunca mostra a lista anterior (molde
 * useCausasDoDia). Com a chave desligada a leitura nem acontece.
 */
export type PropostaDaData = {
  id: string;
  situacao: string;
  nomeReferencia: string;
  inicio: string | null;
  fim: string | null;
  salao: { nome?: string | null } | null;
};

export const ROTULO_SITUACAO: Record<string, string> = {
  RASCUNHO: 'Rascunho',
  EMITIDA: 'Emitida',
  EXPIRADA: 'Expirada',
  CONCLUIDA: 'Concluída',
  CANCELADA: 'Cancelada',
};

export const enderecoDaProposta = (id: string) => `/admin/fechamentos/negociados/${encodeURIComponent(id)}`;

type Lido = { chave: string; propostas: PropostaDaData[] | null };

export function usePropostasDaData(ligado: boolean, data: string | null, unidadeId: string, revisao = 0) {
  const chave = `${data}|${unidadeId}|${revisao}`;
  const [lido, setLido] = useState<Lido | null>(null);

  useEffect(() => {
    if (!ligado || !data) return;
    let ativo = true;
    const parametros = new URLSearchParams({ data });
    if (unidadeId) parametros.set('unidadeId', unidadeId);
    adminFetch(`/api/admin/propostas-fechamento/da-data?${parametros}`, { cache: 'no-store' })
      .then(async (r) => {
        if (!r.ok) return null;
        const corpo = await r.json().catch(() => null);
        return Array.isArray(corpo?.data) ? (corpo.data as PropostaDaData[]) : null;
      })
      .catch(() => null)
      .then((propostas) => { if (ativo) setLido({ chave: `${data}|${unidadeId}|${revisao}`, propostas }); });
    return () => { ativo = false; };
  }, [ligado, data, unidadeId, revisao]);

  if (!ligado || !data) return null;
  return lido?.chave === chave ? lido.propostas : null;
}

type Classes = { painel: string; lista: string; linha: string };

/** Bloco da lista (função, não componente: fica no mesmo render da Agenda). Sem propostas, nada aparece. */
export function blocoPropostasDaData(propostas: PropostaDaData[] | null, classes: Classes) {
  if (!propostas || propostas.length === 0) return null;
  return <div className={classes.painel} data-propostas-da-data="">
    <h3>Propostas desta data</h3>
    <div className={classes.lista}>
      {propostas.map((p) => <div key={p.id} className={classes.linha}>
        <span>{p.nomeReferencia}{p.inicio && p.fim ? ` · ${p.inicio}–${p.fim}` : ''}{p.salao?.nome ? ` · ${p.salao.nome}` : ''}</span>
        <b>{ROTULO_SITUACAO[p.situacao] ?? p.situacao}{p.situacao === 'EXPIRADA' ? ' (informe nova validade)' : ''} · <a href={enderecoDaProposta(p.id)}>Revisar proposta</a></b>
      </div>)}
    </div>
  </div>;
}

/**
 * Endereço do editor novo a partir da Agenda: unidade sempre que houver; data, pacote e horário em foco só com a data
 * escolhida (sem data, o editor abre só com a unidade).
 */
export function enderecoNovoNegociado(p: { unidadeId: string; data: string; pacote: string; configuracaoId: string }) {
  const q = new URLSearchParams();
  if (p.unidadeId) q.set('unidade', p.unidadeId);
  if (p.data) {
    q.set('data', p.data);
    if (p.pacote) q.set('pacote', p.pacote);
    if (p.configuracaoId) q.set('horario', p.configuracaoId);
  }
  const consulta = q.toString();
  return `/admin/fechamentos/negociados/novo${consulta ? `?${consulta}` : ''}`;
}
