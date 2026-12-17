import type { ContratoSnapshot } from "../../repositories/index.ts";
import { renderizarContratoOficialFestaCompletaV1 } from "./festa-completa-v1.ts";
import { renderizarContratoOficialFestasV2 } from './festas-v2.ts';
import { configuracaoModeloOficialV3, renderizarContratoOficialFestasV3 } from './festas-v3.ts';
import { configuracaoModeloOficialV4, renderizarContratoOficialFestasV4 } from './festas-v4.ts';
import { configuracaoModeloOficialV5, renderizarContratoOficialFestasV5 } from './festas-v5.ts';
import { configuracaoModeloOficialV6, renderizarContratoOficialFestasV6 } from './festas-v6.ts';
import { configuracaoModeloOficialV7, renderizarContratoOficialFestasV7 } from './festas-v7.ts';
import { configuracaoModeloOficialV8, renderizarContratoOficialFestasV8 } from './festas-v8.ts';
import { configuracaoModeloOficialV9, renderizarContratoOficialFestasV9 } from './festas-v9.ts';
import { configuracaoModeloOficial } from './configuracao.ts';
import { renderizarContratoAluguelSalao } from './aluguel-salao.ts';
import { ehAluguelDoSalao, perfilAluguelSalao } from './aluguel-salao-perfil.ts';
import { CONTRATO_OFICIAL_TEMPLATE_ATUAL, type GerarContratoOficialInput, type ModeloContratoOficial } from "./models.ts";

const FESTA_COMPLETA: ModeloContratoOficial = {
  modeloCodigo: "FESTA_COMPLETA_V1",
  pacoteCodigo: "COMPLETA",
  pacoteNome: "Festa Completa",
  templateVersao: 1,
  homologadoParaProducao: true,
  renderizar: renderizarContratoOficialFestaCompletaV1,
};

const MODELOS = {
  2: [configuracaoModeloOficial, renderizarContratoOficialFestasV2],
  3: [configuracaoModeloOficialV3, renderizarContratoOficialFestasV3],
  4: [configuracaoModeloOficialV4, renderizarContratoOficialFestasV4],
  5: [configuracaoModeloOficialV5, renderizarContratoOficialFestasV5],
  6: [configuracaoModeloOficialV6, renderizarContratoOficialFestasV6],
  7: [configuracaoModeloOficialV7, renderizarContratoOficialFestasV7],
  8: [configuracaoModeloOficialV8, renderizarContratoOficialFestasV8],
  9: [configuracaoModeloOficialV9, renderizarContratoOficialFestasV9],
} as const;

export function resolverModeloContratoOficial(snapshot: ContratoSnapshot, templateVersao?: number): ModeloContratoOficial | null {
  if (templateVersao === 1) return snapshot.evento.pacote.codigo === 'COMPLETA' ? FESTA_COMPLETA : null;
  // Documento novo usa a versão atual (V9); assinado re-renderiza na versão registrada (1–8 intactas).
  const versao = templateVersao ?? CONTRATO_OFICIAL_TEMPLATE_ATUAL;
  // Aluguel do Salão da Kidmais (09/12/2026): contrato próprio, existe a partir da V7 (antes não havia contrato dele).
  if (ehAluguelDoSalao(snapshot.evento.pacote)) {
    const perfil = perfilAluguelSalao(versao);
    return perfil
      ? { ...perfil, pacoteCodigo: snapshot.evento.pacote.codigo, pacoteNome: snapshot.evento.pacote.nome, homologadoParaProducao: true, renderizar: renderizarContratoAluguelSalao }
      : null;
  }
  const modelo = Object.hasOwn(MODELOS, versao) ? MODELOS[versao as keyof typeof MODELOS] : null;
  if (!modelo) return null;
  const [configuracao, renderizar] = modelo;
  const perfil = configuracao(snapshot.evento.pacote.codigo);
  return perfil ? { ...perfil, pacoteCodigo: snapshot.evento.pacote.codigo, homologadoParaProducao: true, renderizar } : null;
}

export function renderizarContratoOficial(input: GerarContratoOficialInput) {
  const modelo = resolverModeloContratoOficial(input.snapshot, input.templateVersao);
  if (!modelo) return null;
  return modelo.renderizar({ ...input, templateVersao: modelo.templateVersao });
}
