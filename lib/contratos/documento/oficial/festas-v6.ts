import { formatarMoeda } from '../formatters.ts';
import type { ContratoSnapshot } from '../../repositories/index.ts';
import { configuracaoModeloOficialV5, renderizarContratoOficialFestasV5 } from './festas-v5.ts';
import type { ContratoOficialRenderizado, GerarContratoOficialInput } from './models.ts';

export function configuracaoModeloOficialV6(codigo: string) {
  const anterior = configuracaoModeloOficialV5(codigo);
  return anterior ? { ...anterior, modeloCodigo: anterior.modeloCodigo.replace(/_V5$/, '_V6'), templateVersao: 6 as const } : null;
}

/** Cláusula 2 das V1–V5: "O valor da festa contratada é de R$ X." */
const CLAUSULA_VALOR = /^O valor da festa contratada é de .+\.$/;

const UNIDADES: Record<string, [singular: string, plural: string]> = {
  PACOTE: ['pacote', 'pacotes'],
  UNIDADE: ['unidade', 'unidades'],
  CONVIDADO: ['convidado', 'convidados'],
  CENTO: ['cento', 'centos'],
  HORA: ['hora', 'horas'],
  METRO: ['metro', 'metros'],
};

function quantidadeDoAdicional(quantidade: number, unidade: string) {
  const nomes = UNIDADES[unidade];
  // VALOR_FIXO/FIXO e unidade desconhecida: só a quantidade quando passa de 1 (não inventa unidade).
  if (!nomes) return quantidade === 1 ? null : `${quantidade}x`;
  return `${quantidade} ${quantidade === 1 ? nomes[0] : nomes[1]}`;
}

/** Texto de um adicional como foi congelado no snapshot: nome, quantidade, valor e observação. Sem recálculo. */
export function textoAdicionalContrato(a: ContratoSnapshot['contratacao']['adicionais'][number]) {
  const quantidade = quantidadeDoAdicional(a.quantidade, a.unidadeCobranca);
  const valor = a.valorTotal === 0
    ? 'sem custo adicional'
    : quantidade && a.quantidade !== 1
      ? `${formatarMoeda(a.valorUnitario)} cada, total ${formatarMoeda(a.valorTotal)}`
      : formatarMoeda(a.valorTotal);
  const observacao = a.observacoes?.trim() ? `; ${a.observacoes.trim().replace(/[.;]+$/, '')}` : '';
  return `${a.nome.trim()} (${quantidade ? `${quantidade}, ` : ''}${valor}${observacao})`;
}

/**
 * V6 (pedido de Felipe em 01/12/2026, Kidmais):
 * - a Cláusula 2 passa a listar os adicionais contratados, que até a V5 só apareciam no Resumo da Contratação;
 * - sai a linha das testemunhas (o aceite é eletrônico, por código de uso único, e ninguém as preenchia);
 * - sai o "Tema" repetido das observações (continua em Identificação das partes);
 * - diagramação compacta (`layout`), para o contrato caber em 2 páginas.
 * Versões 1 a 5 continuam intactas: o assinado é re-renderizado na versão registrada.
 */
export function renderizarContratoOficialFestasV6(input: GerarContratoOficialInput): ContratoOficialRenderizado {
  const perfil = configuracaoModeloOficialV6(input.snapshot.evento.pacote.codigo);
  if (!perfil) throw new Error('Pacote sem configuração oficial.');
  const documento = renderizarContratoOficialFestasV5(input);

  const valor = documento.clausulas[1];
  if (valor?.numero !== 2 || !CLAUSULA_VALOR.test(valor.texto)) throw new Error('Base jurídica da Cláusula 2 divergente.');
  const adicionais = input.snapshot.contratacao.adicionais ?? [];
  if (adicionais.length) {
    const itens = adicionais.map(textoAdicionalContrato).join('; ');
    documento.clausulas[1] = {
      ...valor,
      texto: `${valor.texto.slice(0, -1)}, já incluídos os itens adicionais contratados: ${itens}.`,
    };
  }

  const tema = documento.observacoes.findIndex((item) => item.startsWith('Tema: '));
  const observacoes = tema >= 0 ? documento.observacoes.filter((_, i) => i !== tema) : documento.observacoes;
  const assinatura = documento.assinatura.filter((item) => !item.startsWith('TESTEMUNHA'));

  return { ...documento, observacoes, assinatura, layout: 'compacto', modeloCodigo: perfil.modeloCodigo, templateVersao: perfil.templateVersao };
}
