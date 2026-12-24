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

/** Eventos da equipe em que `motivo` foi escrito por alguém do buffet. Nos demais o motivo é texto fixo do sistema. */
const MOTIVO_ESCRITO = new Set(['TITULAR_TROCADO', 'TITULAR_REMOVIDO', 'VAGA_ENCERRADA']);
const objeto = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function trocarNomes(v: unknown, prestadorId: string): unknown {
  if (Array.isArray(v)) return v.map(x => trocarNomes(x, prestadorId));
  if (!objeto(v)) return v;
  const novo = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, trocarNomes(x, prestadorId)]));
  if (novo.prestadorId === prestadorId && typeof novo.nome === 'string') novo.nome = NOME_REMOVIDO;
  return novo;
}

/**
 * Devolve os `dados` do evento sem a identificação da pessoa. `motivoAntes` só vem quando havia motivo escrito à mão sobre ELA (é
 * ela quem saiu da vaga), para o chamador trocar o mesmo texto na escala. O que é de outra pessoa no mesmo evento não muda.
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
  const saiu = [novo.de, novo.titular].some(x => objeto(x) && x.prestadorId === prestadorId);
  const motivoAntes = MOTIVO_ESCRITO.has(tipo) && saiu && typeof novo.motivo === 'string' && novo.motivo !== MOTIVO_REMOVIDO ? novo.motivo : null;
  if (motivoAntes !== null) novo.motivo = MOTIVO_REMOVIDO;
  return { dados: novo, motivoAntes, mudou: JSON.stringify(novo) !== JSON.stringify(dados) };
}
