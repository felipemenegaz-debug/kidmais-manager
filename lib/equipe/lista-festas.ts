import { nomeComIdade } from '../festas/buffet.ts';
import { dataValida, precisaRevisar, refDoSnapshot, type RefFesta, type RefVaga } from './domain.ts';
import type { Regra } from './regra-calculo.ts';
import { inteiroConvidados, sugestaoDaFesta, UUID_CANONICO } from './sugestao.ts';

/**
 * Página Equipes (M02-F1b) — regras puras da lista das próximas festas, sem banco.
 *
 * - Período: datas locais de America/Sao_Paulo (o mesmo fuso da F1, lib/equipe/domain.ts). Padrão: de hoje a 60 dias.
 *   Teto de 180 dias: um período maior é encurtado a partir do início e a resposta avisa (`ajustado`).
 * - Situação da equipe pelas vagas VIGENTES (vaga com encerrada_em nulo) e pelo titular vigente (designação com
 *   fim_vigencia nulo; valor desconhecido também conta como titular). Vaga encerrada e designação encerrada não contam.
 * - "A rever": o MESMO critério da tela da festa (precisaRevisar), só nas vagas abertas: data, início ou fim da festa
 *   (snapshot da versão vigente) ou estabelecimento ou salão (fechamento) diferentes do que a vaga conheceu. Troca só do id
 *   da versão contratual não pede revisão.
 */

export const DIAS_PADRAO = 60;
export const DIAS_MAXIMO = 180;
export const MSG_PERIODO_INVALIDO = 'Período inválido. Confira as datas.';

export type Periodo = { de: string; ate: string; ajustado: boolean };
/** M02-F1c.5: quantas festas existem depois do fim do período e a data da próxima (AAAA-MM-DD). Só contagem e data. */
export type FestasDepois = { festas: number; proxima: string };

function somarDias(data: string, dias: number) {
  const d = new Date(data + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}
function diasEntre(de: string, ate: string) {
  return Math.round((new Date(ate + 'T12:00:00Z').getTime() - new Date(de + 'T12:00:00Z').getTime()) / 86_400_000);
}

/** Período pedido (datas "AAAA-MM-DD" ou vazio) a partir de hoje em São Paulo. Data inválida ou fim antes do início: RangeError. */
export function periodoDaLista(hoje: string, de?: string | null, ate?: string | null): Periodo {
  const inicio = de?.trim() || hoje;
  if (!dataValida(inicio)) throw new RangeError(MSG_PERIODO_INVALIDO);
  const fim = ate?.trim() || somarDias(inicio, DIAS_PADRAO);
  if (!dataValida(fim) || fim < inicio) throw new RangeError(MSG_PERIODO_INVALIDO);
  if (diasEntre(inicio, fim) > DIAS_MAXIMO) return { de: inicio, ate: somarDias(inicio, DIAS_MAXIMO), ajustado: true };
  return { de: inicio, ate: fim, ajustado: false };
}

export type CodigoSituacao = 'SEM_EQUIPE' | 'FALTAM' | 'COMPLETA';
export type SituacaoEquipe = {
  situacao: CodigoSituacao; rotulo: string; vagas: number; preenchidas: number; faltam: number; aRever: boolean;
  /** "2 de 3 preenchidas"; null sem vagas. */
  cobertura: string | null;
  /** Entra no filtro "só incompletas": sem equipe, faltando gente ou a rever. */
  pendente: boolean;
};

export function situacaoDaEquipe(vagas: number, preenchidas: number, aRever: boolean): SituacaoEquipe {
  const faltam = Math.max(0, vagas - preenchidas);
  const situacao: CodigoSituacao = vagas === 0 ? 'SEM_EQUIPE' : faltam > 0 ? 'FALTAM' : 'COMPLETA';
  // Rótulos que não se confundem com nome de pacote (há pacote chamado "Completa"): "Equipe completa", "Falta 1 pessoa".
  const rotulo = situacao === 'SEM_EQUIPE' ? 'Sem equipe' : situacao === 'FALTAM' ? (faltam === 1 ? 'Falta 1 pessoa' : `Faltam ${faltam} pessoas`) : 'Equipe completa';
  const revisar = vagas > 0 && aRever;
  return {
    situacao, rotulo, vagas, preenchidas, faltam, aRever: revisar,
    cobertura: vagas ? `${preenchidas} de ${vagas} ${vagas === 1 ? 'preenchida' : 'preenchidas'}` : null,
    pendente: situacao !== 'COMPLETA' || revisar,
  };
}

/** Vaga aberta como a consulta em lote a devolve (sem valores). */
export type VagaDaLista = { ref: RefVaga; temTitular: boolean; funcao: string };

/** Situação de uma festa a partir das vagas abertas e da referência vigente (snapshot + fechamento). */
export function situacaoDaFesta(vagasAbertas: VagaDaLista[], refFesta: RefFesta): SituacaoEquipe {
  const preenchidas = vagasAbertas.filter(v => v.temTitular).length;
  const aRever = vagasAbertas.some(v => precisaRevisar(v.ref, refFesta));
  return situacaoDaEquipe(vagasAbertas.length, preenchidas, aRever);
}

/** Referência vigente da festa pela MESMA leitura da F1 (refDoSnapshot), só com os campos projetados do snapshot. */
export function refDaLinha(l: { evento_data: string | null; horario_inicio: string | null; horario_fim: string | null; estabelecimento_id: string | null; salao_id: string | null }): RefFesta {
  return { ...refDoSnapshot({ evento: { data: l.evento_data, horarioInicio: l.horario_inicio, horarioFim: l.horario_fim } }),
    estabelecimentoId: l.estabelecimento_id ?? null, salaoId: l.salao_id ?? null };
}

export type FestaDaLista = {
  festaId: string; data: string | null; horaInicio: string | null; horaFim: string | null;
  estabelecimento: string | null; salao: string | null; pacote: string | null; convidados: number | null; nome: string;
} & SituacaoEquipe & {
  /**
   * M02-F1c.2, equipe sugerida pela regra do pacote (a MESMA comparação do detalhe e da confirmação). null quando a regra
   * não está instalada (sem a 169) ou a festa não tem sugestão (sem regra, pacote não identificado, convidados ou horário
   * faltando, fora das faixas). sugeridas: pessoas que a regra pede (todas as funções, inclusive as que pedem ajuste de folga);
   * faltam: vagas que dá para criar; ajustar (r2, P2-4 do Astra): vagas que faltam nas funções que pedem ajuste de folga (o lote
   * não as cria). Com faltam > 0 ou ajustar > 0 a festa entra nas pendências ("Sugestão a aplicar"), ANTES do filtro.
   */
  sugestao: { sugeridas: number; faltam: number; ajustar: number } | null;
};

export type Linha = {
  festa_id: string; evento_data: string | null; horario_inicio: string | null; horario_fim: string | null; pacote: string | null; pacote_id: string | null;
  /** r2 (P3-4 do Astra): valor JSON do snapshot com o tipo preservado (#>), lido por inteiroConvidados como no detalhe. */
  convidados: unknown;
  aniversariante_nome: string | null; aniversariante_idade: string | null; aniversariante_nascimento: string | null; nascimento_crm: string | null;
  estabelecimento_id: string | null; salao_id: string | null; estabelecimento: string | null; salao: string | null;
  vaga_id: string | null; ref_data: string | null; ref_inicio: string | null; ref_fim: string | null; ref_estabelecimento_id: string | null; ref_salao_id: string | null;
  tem_titular: boolean | null; funcao: string | null;
};

const inteiro = (t: string | null) => (t !== null && /^\d{1,6}$/.test(t.trim()) ? Number(t.trim()) : null);

/** Id canônico do pacote da versão vigente (o mesmo critério de entradaDoSnapshot); outro texto = não identificado. */
export const pacoteDaLinha = (l: { pacote_id: string | null }) => (l.pacote_id && UUID_CANONICO.test(l.pacote_id) ? l.pacote_id.toLowerCase() : null);

/**
 * Agrupa as linhas (uma por vaga aberta, ou uma só para festa sem vaga) mantendo a ordem do banco. `regras` (pacote → regra
 * da empresa) só quando a 169 está instalada; sem ela (null), nenhuma festa tem sugestão e a lista fica como na F1b.
 */
export function agruparFestas(linhas: Linha[], regras: Map<string, Regra> | null = null): FestaDaLista[] {
  const grupos = new Map<string, { l: Linha; vagas: VagaDaLista[] }>();
  for (const l of linhas) {
    const g = grupos.get(l.festa_id) ?? { l, vagas: [] };
    grupos.set(l.festa_id, g);
    // Toda vaga aberta conta (ref_data é NOT NULL na 167; vazio, se vier, só marca "a rever").
    if (l.vaga_id) {
      const ref: RefVaga = { data: l.ref_data ?? '', inicio: l.ref_inicio, fim: l.ref_fim, estabelecimentoId: l.ref_estabelecimento_id, salaoId: l.ref_salao_id };
      g.vagas.push({ ref, temTitular: l.tem_titular === true, funcao: l.funcao ?? '' });
    }
  }
  return [...grupos.values()].map(({ l, vagas }) => {
    const ref = refDaLinha(l);
    const nome = nomeComIdade({ aniversariante: { nome: l.aniversariante_nome ?? undefined, idadeNoEvento: inteiro(l.aniversariante_idade), dataNascimento: l.aniversariante_nascimento },
      evento: { data: l.evento_data ?? undefined } }, l.nascimento_crm);
    const situacao = situacaoDaFesta(vagas, ref);
    const pacoteId = pacoteDaLinha(l);
    const convidados = inteiroConvidados(l.convidados);
    const s = regras ? sugestaoDaFesta({ pacoteId, convidados, data: ref.data, horaInicio: ref.inicio, horaFim: ref.fim },
      pacoteId ? regras.get(pacoteId) ?? null : null, vagas) : null;
    const sugestao = s?.ok ? { sugeridas: s.funcoes.reduce((n, f) => n + f.exigidas, 0), faltam: s.faltam, ajustar: s.faltamAjuste } : null;
    return {
      festaId: l.festa_id, data: ref.data ?? l.evento_data, horaInicio: ref.inicio, horaFim: ref.fim,
      estabelecimento: l.estabelecimento, salao: l.salao, pacote: l.pacote, convidados, nome,
      ...situacao, pendente: situacao.pendente || (sugestao ? sugestao.faltam + sugestao.ajustar > 0 : false), sugestao,
    };
  });
}

