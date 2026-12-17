import { diaBrasilia } from '../datas-brasilia.ts';
import { configuracaoModeloOficialV7, renderizarContratoOficialFestasV7 } from './festas-v7.ts';
import type { ContratoOficialRenderizado, GerarContratoOficialInput } from './models.ts';

export function configuracaoModeloOficialV8(codigo: string) {
  const anterior = configuracaoModeloOficialV7(codigo);
  return anterior ? { ...anterior, modeloCodigo: anterior.modeloCodigo.replace(/_V7$/, '_V8'), templateVersao: 8 as const } : null;
}

/**
 * V8 (pedido de Felipe em 16/12/2026): o contrato mostra o dia em que foi criado (horário de Brasília), na primeira
 * página e na formalização. A data de cada assinatura fica no registro anexado depois da última assinatura: o arquivo
 * já aceito nunca é reescrito. Cláusulas iguais às da V7; versões 1 a 7 intactas.
 */
export function renderizarContratoOficialFestasV8(input: GerarContratoOficialInput): ContratoOficialRenderizado {
  const perfil = configuracaoModeloOficialV8(input.snapshot.evento.pacote.codigo);
  if (!perfil) throw new Error('Pacote sem configuração oficial.');
  const documento = renderizarContratoOficialFestasV7(input);
  const base = { ...documento, modeloCodigo: perfil.modeloCodigo, templateVersao: perfil.templateVersao };
  if (!input.geradoEm) return base;
  if (!/^Brasília, .+\.$/.test(documento.assinatura[0] ?? '')) throw new Error('Base da formalização divergente.');
  const criadoEm = diaBrasilia(input.geradoEm);
  return { ...base, criadoEm, assinatura: [`Brasília. Contrato criado em ${criadoEm}.`, ...documento.assinatura.slice(1)] };
}
