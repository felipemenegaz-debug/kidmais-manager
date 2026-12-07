/**
 * Textos e regras puras do painel "Modelo em uso" (corrigir o modelo em uso e deixar de usar o modelo próprio).
 * Sem React: testados direto e pela tela.
 */
// Área Documentos (07/12/2026): "Corrigir modelo em uso" passou a se chamar "Editar contrato" (mesmo rascunho de correção).
export const BOTAO_CORRIGIR = 'Editar contrato';
export const BOTAO_DESATIVAR = 'Deixar de usar';
export const BOTAO_VER_PDF = 'Ver em PDF';
export const BOTAO_DO_ZERO = 'Criar do zero';
export const BOTAO_IMPORTAR_PDF = 'Importar de um PDF';
export const AVISO_DO_ZERO =
  'Contrato criado do zero: escreva o texto do buffet no lugar de cada "[escreva aqui …]". Nada muda nos contratos até você publicar. A revisão jurídica do texto é responsabilidade da empresa.';
export const TITULO_DESATIVAR = 'Deixar de usar o modelo próprio';
export const AVISO_CORRECAO =
  'Correção de um modelo publicado: nada muda nos contratos até você publicar. Descartar este rascunho não altera o modelo em uso.';

/**
 * O que acontece com os próximos contratos SEM modelo próprio. Vem do servidor (`semModeloProprio`, mesma regra do
 * gerar_pdf em lib/contratos/documento/fonte.ts): SEM_CONTRATO para qualquer buffet que não a Kidmais (a geração recusa);
 * OFICIAL_KIDMAIS só para a Kidmais, e só nos pacotes que têm modelo oficial.
 */
export type SemModeloProprio = 'SEM_CONTRATO' | 'OFICIAL_KIDMAIS';

export function efeitoSemModelo(sem: SemModeloProprio) {
  return sem === 'OFICIAL_KIDMAIS'
    ? 'Os próximos contratos voltam ao modelo oficial da Kidmais nos pacotes que têm modelo oficial; nos demais pacotes não será possível gerar contrato até publicar outro modelo.'
    : 'Sem modelo próprio, a empresa não consegue gerar contratos novos até publicar outro modelo.';
}
const JA_GERADOS = 'Os contratos já gerados guardam o próprio PDF e não mudam.';
const COMO_VOLTAR = 'Dá para corrigir a última versão, criar do zero ou importar um PDF e publicar quando quiser.';

export function mensagemDesativar(sem: SemModeloProprio) {
  return `${efeitoSemModelo(sem)} ${JA_GERADOS} ${COMO_VOLTAR} Deixar de usar este modelo?`;
}

export function avisoDesativado(versao: number, sem: SemModeloProprio) {
  return `A empresa deixou de usar o modelo próprio (versão ${versao}). ${efeitoSemModelo(sem)} ${JA_GERADOS}`;
}

/** Painel sem modelo ativo e com histórico: o estado fica visível, não só na confirmação. */
export function estadoSemModelo(sem: SemModeloProprio) {
  return `A empresa não está usando modelo próprio. ${efeitoSemModelo(sem)} ${JA_GERADOS} ${COMO_VOLTAR}`;
}

export function avisoCorrecaoAberta(reaberto: boolean) {
  return reaberto ? 'Já havia uma correção deste modelo em andamento; ela foi reaberta.' : '';
}

export function avisoDoZeroAberto(reaberto: boolean) {
  return reaberto ? 'Já havia um contrato criado do zero em andamento; ele foi reaberto.' : '';
}

/**
 * Empresa que nunca publicou modelo próprio (área Documentos): a verdade sobre os contratos de hoje e os dois caminhos.
 * Buffet que não é a Kidmais não tem texto padrão: sem modelo, a geração recusa (SEM_MODELO_EMPRESA).
 */
export function estadoNuncaTeveModelo(sem: SemModeloProprio) {
  const hoje = sem === 'OFICIAL_KIDMAIS'
    ? 'Os contratos usam o modelo oficial da Kidmais nos pacotes que têm modelo oficial; nos demais pacotes não é possível gerar contrato até publicar um.'
    : 'Sem ele, não é possível gerar contratos no admin.';
  return `Esta empresa ainda não tem contrato próprio. ${hoje} Crie o contrato do zero ou importe o PDF que o buffet já usa; nada vale até você revisar e publicar.`;
}

/** Sem modelo em uso: a correção parte da última versão do histórico; nada muda nos contratos até publicar. */
export const BOTAO_CORRIGIR_ULTIMA = 'Corrigir a última versão';

/**
 * Aviso na revisão de uma correção cuja versão de origem não é mais a ativa (a publicação segue a regra atual e
 * substitui o que estiver em uso). Vazio quando a origem ainda é a versão em uso ou o rascunho não é correção.
 */
export function avisoOrigemCorrecao(
  origem: { modeloId: string; versao: number } | null | undefined,
  ativo: { id: string; versao: number } | null | undefined,
) {
  if (!origem || (ativo && ativo.id === origem.modeloId)) return '';
  return ativo
    ? `Esta correção partiu da versão ${origem.versao}, mas o modelo em uso agora é a versão ${ativo.versao}. Publicar substitui a versão ${ativo.versao}.`
    : `Esta correção partiu da versão ${origem.versao}, mas a empresa não está usando modelo próprio agora. Publicar passa a usar este texto nos próximos contratos.`;
}

/**
 * Rascunho (importação ou correção) encerrado por outra pessoa antes de abrir, continuar ou recarregar: o editor não
 * abre; o painel é recarregado. Só diz que o painel foi atualizado se a recarga deu certo.
 */
export function desfechoRascunhoEncerrado(situacao: string, correcao: boolean, painelAtualizado: boolean, doZero = false) {
  const qual = correcao ? 'Esta correção' : 'Este rascunho';
  const painel = painelAtualizado ? '' : ' Não foi possível atualizar o painel; recarregue a página.';
  const novo = correcao ? 'abra uma nova correção' : doZero ? 'crie de novo do zero' : 'importe o arquivo de novo';
  if (situacao === 'PUBLICADA') return `${qual} já foi publicad${correcao ? 'a' : 'o'} em outra tela.${painelAtualizado ? ' O painel foi atualizado com a versão em uso.' : painel}`;
  if (situacao === 'DESCARTADA') return `${qual} foi descartad${correcao ? 'a' : 'o'} em outra tela.${painelAtualizado ? ` O painel foi atualizado; ${novo} se precisar.` : `${painel} Depois, ${novo} se precisar.`}`;
  return '';
}

/** Falha de rede numa leitura (adminFetch relança o erro nativo com `tipo: 'REDE'`): mensagem em português, não "Failed to fetch". */
export const MENSAGEM_FALHA_REDE = 'Falha de conexão. Confira a internet e tente de novo.';
export function mensagemDoErro(e: unknown) {
  if ((e as { tipo?: string } | null)?.tipo === 'REDE') return MENSAGEM_FALHA_REDE;
  return (e as Error)?.message || 'Não foi possível concluir.';
}

/** Versões que já não valem (substituídas ou deixadas de usar), da mais nova para a mais antiga. */
export function versoesAnteriores(versoes: ReadonlyArray<{ versao: number; situacao: string }>) {
  return versoes.filter((v) => v.situacao !== 'ATIVO').map((v) => v.versao);
}
