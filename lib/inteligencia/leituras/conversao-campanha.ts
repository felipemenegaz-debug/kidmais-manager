import { podeLerFinanceiro } from "../../financeiro/leitura.ts";
import {
  entradaDetalheConversaoCopiloto, entradaResumoConversaoCopiloto, exigirLeituraConversao, lerConversaoNoTenant, paraPedido,
} from "../../marketing/conversao-canais.ts";
import type { DetalheConversao, ResumoConversao } from "../../marketing/conversao-campanha.ts";
import type { Ferramenta } from "../ferramentas.ts";
import { PAPEIS_ADMIN } from "./comum.ts";

/**
 * Conversão por campanha no Copiloto (F2): leitura pura do módulo da F1, sem nenhuma conta aqui.
 * - Contagens e taxas: plano MARKETING + capacidade MARKETING_VISUALIZAR (a mesma porta da tela de Marketing).
 * - Valores em reais: a mesma porta das leituras do Financeiro (`podeLerFinanceiro`); sem ela, valor indisponível.
 * - Unidade: só a comprovada no contexto da tela; o modelo informa período, referência e (no detalhe) o número clicado.
 * - Minimização: o detalhe só leva o que está em ItemDetalhe (nome, data, ids opacos); nunca telefone, e-mail ou CPF.
 */
export type ResultadoConversaoCopiloto = {
  capacidade: "conversao_campanhas" | "detalhar_conversao_campanhas";
  estado: "informativo";
  itens: readonly never[];
  conversao: ResumoConversao | DetalheConversao;
};

function ferramenta(detalhe: boolean): Ferramenta<ResultadoConversaoCopiloto> {
  const capacidade = detalhe ? "detalhar_conversao_campanhas" as const : "conversao_campanhas" as const;
  const entrada = detalhe ? entradaDetalheConversaoCopiloto : entradaResumoConversaoCopiloto;
  return {
    nome: detalhe ? "marketing.conversao.detalhe" : "marketing.conversao.resumo",
    capacidade,
    classe: "READ",
    grupo: "READ",
    entrada,
    papeis: PAPEIS_ADMIN,
    descricao: detalhe
      ? "Lista que reproduz um número da conversão por campanha (leitura SAFRA ou MOVIMENTO, indicador e linha), no período informado."
      : "Conversão por campanha no período: contatos que entraram (safra) e o que aconteceu no período (movimento), por campanha e origem.",
    preparar(parametros) {
      const p = entrada.parse(parametros ?? {});
      return async (tx, tenant, contexto) => {
        await exigirLeituraConversao(tx, tenant);
        const conversao = await lerConversaoNoTenant(tx, tenant, paraPedido({ ...p, unidadeId: contexto.estabelecimento ?? null }), {
          valores: podeLerFinanceiro(tenant), agora: new Date(contexto.geradoEm),
        });
        return { capacidade, estado: "informativo", itens: [], conversao };
      };
    },
  };
}

export const conversaoCampanhas = ferramenta(false);
export const detalharConversaoCampanhas = ferramenta(true);
