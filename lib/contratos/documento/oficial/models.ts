import type { ContratoSnapshot } from "../../repositories/index.ts";

/**
 * S-E (plano S-E/S-D rev. 4.1): V5 = V4 + salão fixado (snapshot V3); sem salão, texto igual ao da V4.
 * V6 (01/12/2026): V5 + adicionais na Cláusula 2, sem testemunhas, sem o tema repetido e com o layout compacto.
 * V7 (07/12/2026): V6 + Cláusula 5 sem as 18 lembrancinhas nos pacotes que não incluem lembrancinha.
 * V8 (16/12/2026): V7 + dia da criação do contrato (horário de Brasília) na primeira página e na formalização.
 * V9 (16/12/2026): V8 + integridade, aceite, formalização e registro das assinaturas num bloco só, na última página.
 */
export const CONTRATO_OFICIAL_TEMPLATE_ATUAL = 9 as const;

export type ContratoOficialTemplateVersao = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

export type ContratoOficialClausula = {
  numero: number;
  texto: string;
  destaques?: string[];
};

export type ContratoOficialRenderizado = {
  /** Modelos oficiais Kidmais: 1 a 9. Modelo da empresa (072): a versão do modelo publicado. */
  templateVersao: number;
  modeloCodigo: string;
  pacoteCodigo: string;
  pacoteNome: string;
  homologadoParaProducao: boolean;
  titulo: string;
  subtitulo: string;
  avisoHomologacao: string | null;
  contratada: string[];
  contratante: string[];
  preambulo: string[];
  clausulas: ContratoOficialClausula[];
  observacoes: string[];
  integridade: string[];
  assinatura: string[];
  /** Só no modelo da empresa: decide o nome do cabeçalho. O modelo oficial da Kidmais não usa este campo. */
  marca?: { kidmais: boolean; nome: string | null };
  /**
   * Só a partir da V6 oficial: diagramação compacta (título da cláusula na mesma linha, espaços menores). Ausente, o
   * PDF sai byte a byte como antes, o que mantém conferíveis os contratos já assinados nas versões 1 a 5.
   */
  layout?: "compacto";
  /** DD/MM/AAAA de Brasília, impresso na primeira página. Ausente (versões 1 a 7), o PDF sai byte a byte como antes. */
  criadoEm?: string;
  /**
   * Bloco único "Assinaturas" (V9 oficial e modelo da empresa): substitui as seções de integridade e formalização e
   * reserva a área que o registro das assinaturas preenche depois. Ausente, o PDF sai byte a byte como antes.
   */
  blocoAssinaturas?: { criacao: string; aceite?: string; partes: string[] };
};

export type GerarContratoOficialInput = {
  snapshot: ContratoSnapshot;
  numeroVersao: number;
  snapshotHash: string;
  geradoEm?: string | null;
  templateVersao?: ContratoOficialTemplateVersao;
};

export type ModeloContratoOficial = {
  modeloCodigo: string;
  pacoteCodigo: string;
  pacoteNome: string;
  templateVersao: ContratoOficialTemplateVersao;
  homologadoParaProducao: boolean;
  renderizar(input: GerarContratoOficialInput): ContratoOficialRenderizado;
};
