import { configuracaoModeloOficial } from './oficial/configuracao.ts';
import { ehAluguelDoSalao } from './oficial/aluguel-salao-perfil.ts';

/**
 * De onde sai o PDF de um contrato novo (regra do `gerar_pdf`, administrativo.service.ts). Uma função só, usada pelo
 * servidor ao gerar e pela tela para avisar antes: os dois não podem divergir (plano UX achados Frente C, rev. 3).
 *   - modelo próprio ATIVO (072) → EMPRESA, qualquer que seja o pacote;
 *   - sem modelo, com a 072, empresa que não é a Kidmais → SEM_MODELO_EMPRESA (o servidor recusa);
 *   - demais casos (Kidmais, ou antes da 072) → modelo fixo do pacote, se existir; senão SEM_TEMPLATE_OFICIAL (recusa).
 */
export type FonteDocumentoContrato = 'EMPRESA' | 'OFICIAL_KIDMAIS' | 'SEM_MODELO_EMPRESA' | 'SEM_TEMPLATE_OFICIAL';
export type BaseDocumentoContrato = { migration072: boolean; modeloEmpresaAtivo: boolean; empresaKidmais: boolean };

export const MENSAGEM_SEM_MODELO_EMPRESA = 'Esta empresa ainda não tem contrato próprio. Crie ou importe em Configurações › Documentos › Contrato do buffet.';
export const MENSAGEM_SEM_TEMPLATE_OFICIAL = 'Pacote sem template oficial disponível.';

/** `pacoteNome`: o Aluguel do Salão da Kidmais é reconhecido pelo nome (código P_… muda por ambiente). */
export function fonteDoDocumentoContrato(e: BaseDocumentoContrato & { pacoteCodigo: string; pacoteNome?: string | null }): FonteDocumentoContrato {
  if (e.modeloEmpresaAtivo) return 'EMPRESA';
  if (e.migration072 && !e.empresaKidmais) return 'SEM_MODELO_EMPRESA';
  return configuracaoModeloOficial(e.pacoteCodigo) || ehAluguelDoSalao({ codigo: e.pacoteCodigo, nome: e.pacoteNome })
    ? 'OFICIAL_KIDMAIS'
    : 'SEM_TEMPLATE_OFICIAL';
}

/**
 * Painel do modelo de contrato: o que vale para os próximos contratos SEM modelo próprio ativo, pela mesma regra acima
 * (não é outra regra). SEM_CONTRATO: o servidor recusa gerar (SEM_MODELO_EMPRESA). OFICIAL_KIDMAIS: modelo fixo nos
 * pacotes que têm; nos demais, SEM_TEMPLATE_OFICIAL.
 */
export type SemModeloProprio = 'SEM_CONTRATO' | 'OFICIAL_KIDMAIS';
export function semModeloProprio(base: BaseDocumentoContrato): SemModeloProprio {
  return fonteDoDocumentoContrato({ ...base, modeloEmpresaAtivo: false, pacoteCodigo: '' }) === 'SEM_MODELO_EMPRESA' ? 'SEM_CONTRATO' : 'OFICIAL_KIDMAIS';
}
