/**
 * Regra da remoção de dados do profissional a pedido (D-EF-8, aprovada por Felipe em 24/12/2026), sem banco.
 *
 * - Quem nunca trabalhou perde o nome na hora. Quem já trabalhou, ou tem compensação combinada a comprovar, mantém só o nome no
 *   cadastro, ligado às escalas e aos valores, até 5 anos depois da última festa: é o registro do pagamento.
 * - Nos dois casos saem telefone, funções, valor padrão, o nome copiado nos históricos e os motivos escritos à mão sobre a pessoa.
 */
export const ANOS_DO_REGISTRO = 5;
export const NOME_REMOVIDO = 'Profissional removido';
export const MOTIVO_REMOVIDO = 'Texto removido a pedido do profissional.';

/** Cancelamento da contratação: o texto da Gestão vai junto para a equipe (lib/contratos/services/equipe-cancelamento.service.ts). */
export const PREFIXO_CANCELADA = 'Contratação cancelada: ';
export const MOTIVO_CANCELADA_REMOVIDO = `Contratação cancelada. ${MOTIVO_REMOVIDO}`;

/** Eventos da equipe em que `motivo` foi escrito por alguém do buffet. Nos demais o motivo é texto fixo do sistema. */
const MOTIVO_ESCRITO = new Set(['TITULAR_TROCADO', 'TITULAR_REMOVIDO', 'VAGA_ENCERRADA']);
/** Uma escala da pessoa com o turno que valia para ela (não o de hoje, se a vaga mudou depois que ela saiu). */
export type EscalaDoPrazo = {
  inicio: Date; fim: Date; entrouEm: Date; saiuEm: Date | null; canceladaEm: Date | null;
  /** Há valor combinado (inclusive R$ 0,00) ou a confirmar pela Gestão. */
  comValor: boolean;
  tipo: string | null; avisadoEm: Date | null; contestado: boolean;
};
/**
 * Há trabalho a comprovar nesta escala? Quem faltou, desistiu ou foi dispensado antes do turno, ou teve a festa cancelada antes, não
 * trabalhou. Na dúvida o registro fica (apagar não tem volta): fato contestado sem resposta, saída no meio do turno e quem foi escalado
 * só depois do fim, mas com valor combinado (é assim que o buffet anota quem cobriu de última hora).
 */
export function trabalhou(e: EscalaDoPrazo, agora: Date) {
  if (e.contestado) return true;
  if (e.inicio > agora) return false;
  if (e.tipo === 'CUMPRIU') return true;
  if (e.canceladaEm && e.canceladaEm <= e.inicio) return false;
  if (e.saiuEm && e.saiuEm <= e.inicio) return false;
  if (e.tipo === 'FALTA_SEM_AVISO') return false;
  if (e.tipo === 'MOTIVO_ACEITO' && (!e.saiuEm || e.saiuEm >= e.fim)) return false;
  if ((e.tipo === 'DESISTIU' || e.tipo === 'DISPENSADO_PELO_BUFFET') && e.avisadoEm && e.avisadoEm <= e.inicio) return false;
  return e.entrouEm < e.fim || e.comValor;
}

const objeto = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function trocarNomes(v: unknown, prestadorId: string): unknown {
  if (Array.isArray(v)) return v.map(x => trocarNomes(x, prestadorId));
  if (!objeto(v)) return v;
  const novo = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, trocarNomes(x, prestadorId)]));
  if (novo.prestadorId === prestadorId && typeof novo.nome === 'string') novo.nome = NOME_REMOVIDO;
  return novo;
}

/**
 * Devolve os `dados` do evento sem a identificação da pessoa. `motivoAntes` só vem quando havia motivo escrito à mão num evento de que
 * ela participa: na troca, o texto pode falar de quem saiu ou de quem entrou. O chamador troca o mesmo texto na escala de `quemSaiu`. O nome das
 * outras pessoas, no mesmo evento, não muda.
 */
export function limparDados(tipo: string, dados: Record<string, unknown>, prestadorId: string, eventoDela: boolean) {
  const novo = trocarNomes(dados, prestadorId) as Record<string, unknown>;
  if (eventoDela && typeof novo.nome === 'string') novo.nome = NOME_REMOVIDO;
  if (eventoDela && tipo.startsWith('PRESTADOR_')) {
    delete novo.funcoes;
    for (const lado of ['antes', 'depois']) if (objeto(novo[lado])) {
      const { nome: _n, funcoes: _f, ...resto } = novo[lado] as Record<string, unknown>;
      void _n; void _f;
      novo[lado] = resto;
    }
  }
  const participa = [novo.de, novo.para, novo.titular].some(x => objeto(x) && x.prestadorId === prestadorId);
  const saida = [novo.de, novo.titular].find(objeto), quemSaiu = typeof saida?.prestadorId === 'string' ? saida.prestadorId : null;
  // Convite revogado à mão: o motivo é livre e fica também na oferta. O do cancelamento da contratação é tratado à parte.
  if (eventoDela && tipo === 'OFERTA_REVOGADA' && typeof novo.motivo === 'string' && !novo.motivo.startsWith('Contratação cancelada')) novo.motivo = MOTIVO_REMOVIDO;
  const motivoAntes = MOTIVO_ESCRITO.has(tipo) && participa && typeof novo.motivo === 'string' && novo.motivo !== MOTIVO_REMOVIDO ? novo.motivo : null;
  if (motivoAntes !== null) novo.motivo = MOTIVO_REMOVIDO;
  return { dados: novo, motivoAntes, quemSaiu, mudou: JSON.stringify(novo) !== JSON.stringify(dados) };
}
