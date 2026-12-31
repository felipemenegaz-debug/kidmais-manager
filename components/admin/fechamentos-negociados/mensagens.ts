/**
 * Fechamento negociado (etapa 3): erros das rotas em português simples, sem código técnico. O texto do servidor só é
 * usado nos códigos que já mandam uma frase pronta para a pessoa (ex.: "O pacote X comporta até N convidados.");
 * o restante tem frase fixa aqui. Resposta sem código conhecido vira frase fixa: conflito (409) ou genérica (5xx, rede).
 */
export type CorpoDeErro = { codigo?: unknown; erro?: unknown } | null | undefined;

const FIXAS: Record<string, string> = {
  PROPOSTA_ALTERADA: 'Esta proposta mudou desde que você a abriu. Para não gravar por cima, abra a versão atual.',
  PROPOSTA_REVISADA: 'Esta proposta mudou desde que você a abriu. Para não gravar por cima, abra a versão atual.',
  VALIDADE_NO_PASSADO: 'A validade da proposta precisa estar no futuro.',
  VALIDADE_APOS_EVENTO: 'A validade da proposta precisa terminar antes do início da festa.',
  HORARIO_NAO_DISPONIVEL: 'Este horário está ocupado na agenda. Escolha outro horário ou outra data.',
  BUFFET_SEM_OPCOES_SUFICIENTES: 'O buffet deste pacote não tem opções suficientes para a cliente escolher. Ajuste o cardápio do pacote em Configurações → Pacotes.',
  CATEGORIA_HORARIO_NAO_CONFIGURADA: 'Este horário ainda não tem categoria de preço configurada. Ajuste em Configurações → Agenda.',
  UNIDADE_INVALIDA: 'Escolha uma unidade ativa desta empresa.',
  UNIDADE_OBRIGATORIA: 'Escolha a unidade da festa.',
  UNIDADE_PRINCIPAL_SEM_REGIME: 'Escolha a unidade pelo nome.',
  PACOTE_INVALIDO: 'Este pacote não está disponível nesta empresa.',
  PROPOSTA_NAO_ENCONTRADA: 'Proposta não encontrada.',
  PROPOSTA_SITUACAO_INVALIDA: 'Esta proposta não aceita mais esta ação. Recarregue a página para ver a situação atual.',
  PROPOSTA_JA_PUBLICADA: 'Esta proposta já foi publicada. Recarregue a página para continuar pela revisão.',
  PROPOSTA_NAO_PUBLICADA: 'Esta proposta ainda não foi publicada.',
  CHAVE_PUBLICACAO_REUTILIZADA: 'Esta publicação já foi feita com outros dados. Recarregue a página e publique de novo.',
  INTENCAO_JA_USADA: 'Esta proposta já foi criada com outros dados. Abra a lista de fechamentos negociados para continuar por ela.',
  ADICIONAL_NAO_VINCULADO: 'Um dos adicionais não é oferecido como extra neste pacote. Retire-o ou escolha outro.',
  SALAO_NAO_SE_APLICA: 'Esta unidade não escolhe salão por festa.',
  SALAO_NAO_SERVE: 'O salão escolhido não serve a este horário e a estes convidados.',
  VALOR_FORA_DOS_LIMITES: 'O valor ficou fora dos limites aceitos. Confira os valores digitados.',
  CONTRATO_ABAIXO_DE_UM_CENTAVO: 'O valor do contrato ficou abaixo de um centavo. Confira os valores digitados.',
  DADOS_INVALIDOS: 'Confira os campos: há algum valor faltando ou fora do formato.',
  NAO_INSTALADO: 'O fechamento negociado ainda não está disponível nesta instalação.',
  NAO_ENCONTRADO: 'Página não encontrada.',
  // Orçamento com opções (186).
  OPCOES_DESLIGADAS: 'As propostas com mais de uma opção não estão disponíveis agora. Deixe um pacote só para continuar.',
  SEM_SALAO_COMUM: 'Nenhum salão livre neste horário serve a todas as opções. Troque o pacote de uma delas ou o horário.',
  // Etapa 5: revisão de proposta concluída.
  UNIDADE_INVARIANTE: 'A unidade de um pedido concluído não muda. Para outra unidade, cancele o pedido e faça uma nova proposta.',
  NOME_REFERENCIA_FIXO: 'O nome de referência de uma proposta concluída não muda.',
  PROPOSTA_NAO_CONCLUIDA: 'Esta proposta não está concluída. Recarregue a página para ver a situação atual.',
};

/** Códigos cujo texto do servidor já é uma frase simples para a pessoa (com nome do pacote, convidados etc.). */
const COM_TEXTO_DO_SERVIDOR = new Set([
  'PACOTE_SEM_LINHA_NA_TABELA', 'CONVIDADOS_ACIMA_DO_PACOTE', 'SEM_SALAO_PARA_CONVIDADOS', 'CONDICAO_PIX_INVALIDA',
  // Etapa 5: o servidor diz por que o pedido não aceita mais revisão (pré-reserva, contrato, assinado, cancelado).
  'REVISAO_POS_CONCLUSAO_BLOQUEADA',
]);

export const MENSAGEM_GENERICA = 'Não foi possível concluir agora. Tente de novo em instantes.';
/** Conflito (409) de código que a tela não conhece: frase fixa, nunca o texto do servidor (r1 Astra P2). */
export const MENSAGEM_CONFLITO = 'Não foi possível concluir: a proposta ou a agenda mudou. Recarregue a página e confira antes de tentar de novo.';

export function mensagemDoErro(status: number, corpo: CorpoDeErro): string {
  const codigo = typeof corpo?.codigo === 'string' ? corpo.codigo : '';
  const erro = typeof corpo?.erro === 'string' ? corpo.erro.trim() : '';
  if (COM_TEXTO_DO_SERVIDOR.has(codigo) && erro) return erro;
  // Orçamento com opções: o servidor diz qual opção tem o problema no começo da frase; a frase fixa continua dizendo.
  const opcao = /^Opção [ABC], .+?: /.exec(erro)?.[0] ?? '';
  if (FIXAS[codigo]) return `${opcao}${FIXAS[codigo]}`;
  if (status === 401) return 'Sua sessão terminou. Entre de novo para continuar.';
  if (status === 403) return 'Esta ação é feita pela Gestão.';
  if (status === 409) return MENSAGEM_CONFLITO;
  return MENSAGEM_GENERICA;
}
