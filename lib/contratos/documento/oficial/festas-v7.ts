import { PACOTES_COM_LEMBRANCINHA_INCLUSA } from '../../../comercial/adicionais-elegiveis.ts';
import { configuracaoModeloOficialV6, renderizarContratoOficialFestasV6 } from './festas-v6.ts';
import type { ContratoOficialRenderizado, GerarContratoOficialInput } from './models.ts';

export function configuracaoModeloOficialV7(codigo: string) {
  const anterior = configuracaoModeloOficialV6(codigo);
  return anterior ? { ...anterior, modeloCodigo: anterior.modeloCodigo.replace(/_V6$/, '_V7'), templateVersao: 7 as const } : null;
}

/** Cláusula 5 das V1–V6 (18 lembrancinhas inclusas), igual para todos os pacotes. */
const CLAUSULA_LEMBRANCINHAS = /^A CONTRATANTE fornecerá até 18 lembrancinhas /;

export const CLAUSULA_CINCO_SEM_LEMBRANCINHA_V7 =
  'O pacote contratado não inclui lembrancinhas. Lembrancinhas contratadas como item adicional constam da Cláusula 2.';

/**
 * V7 (pedido de Felipe em 07/12/2026, Kidmais): a Cláusula 5 (até 18 lembrancinhas) só vale para os pacotes que
 * incluem lembrancinha (Mini Festa, Completa e Premium, a mesma regra dos adicionais). Nos demais (Pocket, Compacta,
 * Essencial, Pizza Party), a Cláusula 5 diz que o pacote não inclui lembrancinhas. A numeração não muda.
 * Versões 1 a 6 continuam intactas: o assinado é re-renderizado na versão registrada.
 */
export function renderizarContratoOficialFestasV7(input: GerarContratoOficialInput): ContratoOficialRenderizado {
  const codigo = input.snapshot.evento.pacote.codigo;
  const perfil = configuracaoModeloOficialV7(codigo);
  if (!perfil) throw new Error('Pacote sem configuração oficial.');
  const documento = renderizarContratoOficialFestasV6(input);
  const lembrancinhas = documento.clausulas[4];
  if (lembrancinhas?.numero !== 5 || !CLAUSULA_LEMBRANCINHAS.test(lembrancinhas.texto)) throw new Error('Base jurídica da Cláusula 5 divergente.');
  if (!PACOTES_COM_LEMBRANCINHA_INCLUSA.includes(codigo)) {
    documento.clausulas[4] = { numero: 5, texto: CLAUSULA_CINCO_SEM_LEMBRANCINHA_V7 };
  }
  return { ...documento, modeloCodigo: perfil.modeloCodigo, templateVersao: perfil.templateVersao };
}
