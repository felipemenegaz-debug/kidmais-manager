import { configuracaoModeloOficialV8, renderizarContratoOficialFestasV8 } from './festas-v8.ts';
import type { ContratoOficialRenderizado, GerarContratoOficialInput } from './models.ts';

export function configuracaoModeloOficialV9(codigo: string) {
  const anterior = configuracaoModeloOficialV8(codigo);
  return anterior ? { ...anterior, modeloCodigo: anterior.modeloCodigo.replace(/_V8$/, '_V9'), templateVersao: 9 as const } : null;
}

/** Encurtada a pedido de Felipe em 16/12/2026, com a V9 só em staging. É o único ponto do contrato em que as partes aceitam o meio eletrônico. */
export const ACEITE_BLOCO_ASSINATURAS = 'As partes aceitam a assinatura eletrônica deste contrato.';

/** "CONTRATANTE: Maria - CPF 1" vira "Contratante: Maria, CPF 1". */
function parte(linhas: string[], rotulo: 'CONTRATANTE' | 'CONTRATADA') {
  for (const linha of linhas) {
    const m = /^(CONTRATANTE|CONTRATADA): (.+) - (CPF|CNPJ) (.+)$/.exec(linha.replace(/\s+/g, ' ').trim());
    if (m?.[1] === rotulo) return `${rotulo === 'CONTRATANTE' ? 'Contratante' : 'Contratada'}: ${m[2]}, ${m[3]} ${m[4]}`;
  }
  throw new Error('Base da formalização divergente.');
}

/**
 * V9 (pedido de Felipe em 16/12/2026): integridade, aceite, formalização e o registro das assinaturas viram um bloco só
 * na última página. `integridade` e `assinatura` continuam nos dados (o rodapé usa o hash), mas não são impressas.
 * Cláusulas iguais às da V8; versões 1 a 8 intactas.
 */
export function renderizarContratoOficialFestasV9(input: GerarContratoOficialInput): ContratoOficialRenderizado {
  const perfil = configuracaoModeloOficialV9(input.snapshot.evento.pacote.codigo);
  if (!perfil) throw new Error('Pacote sem configuração oficial.');
  const documento = renderizarContratoOficialFestasV8(input);
  const base = { ...documento, modeloCodigo: perfil.modeloCodigo, templateVersao: perfil.templateVersao };
  // Sem instante não há contrato a imprimir (o gerador de PDF recusa): o Wall-e só lê as cláusulas.
  if (!documento.criadoEm) return base;
  return {
    ...base,
    blocoAssinaturas: {
      criacao: `${documento.assinatura[0]} Versão ${input.numeroVersao}.`,
      aceite: ACEITE_BLOCO_ASSINATURAS,
      partes: [parte(documento.assinatura, 'CONTRATANTE'), parte(documento.assinatura, 'CONTRATADA')],
    },
  };
}
