'use client';

import { useEffect, useState } from 'react';
import type { CausaIndisponibilidade, OcupantesDoDia, OrigemOcupacao } from '@/lib/agenda/ocupantes-do-dia';
import type { RegraDoImpedimento } from '@/lib/disponibilidade/services/availability.service';
import { adminFetch } from '@/lib/http/admin-fetch';
import { formatarInstanteSP } from '@/lib/pre-reserva/apresentacao-admin';

/**
 * Etapa A do fechamento negociado: por que o horário está indisponível, na Agenda do painel. Os dados vêm de
 * /api/admin/agenda/ocupantes-do-dia, que só manda nome, tema e link quando a festa é comprovadamente da empresa do
 * tenant (lib/agenda/ocupantes-do-dia.ts; pela empresa desde 05/12/2026); fora disso, só "Horário ocupado".
 */

const NAO_INFORMADO = 'não informado';

const TEXTO_REGRA: Record<RegraDoImpedimento, string> = {
  SOBREPOSICAO: 'no mesmo horário',
  INTERVALO_MINIMO: 'dentro do intervalo mínimo entre festas',
  LIMITE_DIARIO: 'limite de festas do dia atingido',
  CAPACIDADE_HORARIO: 'capacidade do horário atingida',
};

type Lido = { chave: string; ocupantes: OcupantesDoDia | null };

/** Causas do dia, presas à chave dia/unidade/revisão de que vieram (como SaloesDoDia). */
export function useCausasDoDia(data: string | null, unidadeId: string, revisao: number) {
  const chave = `${data}|${unidadeId}|${revisao}`;
  const [lido, setLido] = useState<Lido | null>(null);

  useEffect(() => {
    if (!data) return;
    let ativo = true;
    const parametros = new URLSearchParams({ data });
    if (unidadeId) parametros.set('unidadeId', unidadeId);
    adminFetch(`/api/admin/agenda/ocupantes-do-dia?${parametros}`, { cache: 'no-store' })
      .then(async (r) => (r.ok ? ((await r.json()).data as OcupantesDoDia) : null))
      .catch(() => null)
      .then((ocupantes) => { if (ativo) setLido({ chave: `${data}|${unidadeId}|${revisao}`, ocupantes }); });
    return () => { ativo = false; };
  }, [data, unidadeId, revisao]);

  const ocupantes = lido?.chave === chave ? lido.ocupantes : null;
  return (configuracaoId: string | undefined, inicio: string, fim: string): CausaIndisponibilidade[] | null => {
    if (!ocupantes?.suportado || !configuracaoId) return null;
    const periodo = ocupantes.periodos.find((p) => p.configuracaoId === configuracaoId);
    return periodo?.horarios.find((h) => h.inicio === inicio && h.fim === fim)?.causas ?? null;
  };
}

const valor = (v: string | number | null | undefined) => (v === null || v === undefined || v === '' ? NAO_INFORMADO : String(v));

// F4b (21.5): a reserva do contrato aparece como "Reservado (contrato)" com o prazo, nunca como "Festa" nem "Ocupado".
const NOMES_ORIGEM: Record<OrigemOcupacao, string> = { CONFIRMADA: 'Festa', REVISAO_DESTINO: 'Festa', PRE_RESERVA: 'Pré-reserva', RESERVA_CONTRATO: 'Reservado (contrato)' };
const LINKS_ORIGEM: Record<OrigemOcupacao, string> = { CONFIRMADA: 'Abrir festa', REVISAO_DESTINO: 'Abrir festa', PRE_RESERVA: 'Abrir pedido', RESERVA_CONTRATO: 'Abrir contrato' };
const NOME_ORIGEM = (o: OrigemOcupacao) => NOMES_ORIGEM[o];
const LINK_ORIGEM = (o: OrigemOcupacao) => LINKS_ORIGEM[o];
// r1 (Fable P3): prazo curto, sem segundos nem fuso, no horário de São Paulo.
const PRAZO = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** Prazo da reserva do contrato (", até dd/mm/aaaa hh:mm"), só para RESERVA_CONTRATO com um instante válido. */
const prazoDaReserva = (c: Extract<CausaIndisponibilidade, { tipo: 'FESTA' }>) => {
  const t = c.origem === 'RESERVA_CONTRATO' && c.garantidaAte ? Date.parse(c.garantidaAte) : NaN;
  return Number.isFinite(t) ? `, até ${PRAZO.format(new Date(t)).replace(', ', ' ')}` : '';
};

function tituloDaFesta(c: Extract<CausaIndisponibilidade, { tipo: 'FESTA' }>) {
  const nome = NOME_ORIGEM(c.origem);
  return `${nome} ${c.inicio}–${c.fim}${c.salao ? ` · ${c.salao}` : ''}${prazoDaReserva(c)} (${TEXTO_REGRA[c.regra]})`;
}

/**
 * Uma linha por causa, para a lista de alternativas. A festa com remarcação para o mesmo horário entra duas vezes nas
 * causas (a festa e a remarcação): o aviso diferencia as duas, e linhas iguais aparecem uma vez só.
 */
export function resumoDasCausas(causas: CausaIndisponibilidade[]) {
  const linhas = causas.map((c) => {
    if (c.tipo === 'BLOQUEIO') return `Bloqueio: ${c.motivo}`;
    // OCUPADO (sem pertencimento): só o texto genérico; o intervalo é o do próprio candidato.
    if (c.tipo === 'MOTIVO' || c.tipo === 'OCUPADO') return c.texto;
    const quem = c.aniversariante ?? c.contratante;
    const aviso = c.aviso ? `, ${c.aviso.toLowerCase()}` : '';
    return `${NOME_ORIGEM(c.origem)}${quem ? ` de ${quem}` : ''} ${c.inicio}–${c.fim}${prazoDaReserva(c)} (${TEXTO_REGRA[c.regra]}${aviso})`;
  });
  return [...new Set(linhas)].join('; ');
}

const ALCANCE = { UNIDADE: 'desta unidade', EMPRESA: 'da empresa', GLOBAL: 'geral' } as const;

/** Detalhe de cada causa, dentro do card "Disponibilidade física". */
export function CausasDetalhadas({ causas }: { causas: CausaIndisponibilidade[] }) {
  return <>
    {causas.map((c, i) => {
      if (c.tipo === 'BLOQUEIO') {
        return <small key={i} data-causa="BLOQUEIO">
          Bloqueio {ALCANCE[c.alcance]} ({c.periodo}): {c.motivo}{c.observacoes ? ` · ${c.observacoes}` : ''}
        </small>;
      }
      if (c.tipo === 'MOTIVO' || c.tipo === 'OCUPADO') return <small key={i} data-causa={c.tipo}>{c.texto}</small>;
      return <small key={i} data-causa="FESTA" data-origem={c.origem}>
        <b>{tituloDaFesta(c)}</b>
        {c.aviso && <> · {c.aviso}</>}
        {c.origem === 'PRE_RESERVA' && c.garantidaAte && <> · garantida até {formatarInstanteSP(c.garantidaAte)}</>}
        <br />
        Contratante: {valor(c.contratante)} · Aniversariante: {valor(c.aniversariante)}
        {' '}({c.idade === null ? `idade ${NAO_INFORMADO}` : `${c.idade} ${c.idade === 1 ? 'ano' : 'anos'}`})
        <br />
        Tema: {valor(c.tema)} · Pacote: {valor(c.pacote)} · Convidados: {valor(c.convidados)} · Salão: {valor(c.salao)}
        {c.link && <> · <a href={c.link}>{LINK_ORIGEM(c.origem)}</a></>}
      </small>;
    })}
  </>;
}
