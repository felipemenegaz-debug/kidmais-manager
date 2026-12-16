/**
 * Catálogo das versões PUBLICADAS dos documentos legais anteriores às vigentes (grupo B, revisão 00cecac, P2-B2): texto
 * canônico e SHA-256 de cada versão, reconstruídos do histórico do Git da base staging 326895e com o módulo de cada
 * commit (gerado; não editar à mão), mais as vigentes do staging fc3e857f (commit d9bf69ff), substituídas pela R-5, e as R-5 2026-11-15 (commit b4997343, LIVE em staging 16/11/2026), substituídas pelas 2026-11-17, e os Termos 2026-11-17 (commit 9ddfe7ad), substituídos pelos 2026-11-25 (tarifas da Meta na conta do buffet), e os Termos 2026-11-25 (commit 4139c220), substituídos pelos 2026-12-01 (Fundador com 20% do 13º mês em diante), e o DPA e o Aviso 2026-11-17 (commit 9ddfe7ad) e os Termos 2026-12-01 (commit 26a65063), substituídos pelos 2026-12-02 (transcrição de mensagens de voz do atendimento), e o Aviso 2026-12-02 (commit 172f85aa), substituído pelo 2026-12-07 (área da família), e o Aviso 2026-12-07 (commit 85178d25) e o DPA e os Termos 2026-12-02 (commit 0d48569c), substituídos pelos 2026-12-10 (importação de contratos por IA), e o Aviso 2026-12-10 (commit c9595125), substituído pelo 2026-12-11 (várias festas na área da família), e o Aviso 2026-12-11 (commit 99f9af46), substituído pelo 2026-12-13 (lembrete de aniversário), e o Aviso 2026-12-13 (commit 95f5e7dc), substituído pelo 2026-12-16 (link do cliente na área da família). Permite recuperar o texto exato de aceites antigos, conferido pelo hash. Versões
 * locais nunca publicadas ficam fora. Versão sem texto aqui nem no banco é lacuna explícita (404), nunca trocada.
 */
import { VERSOES_DPA } from './documentos-legais-historico-dpa.ts';
import { VERSOES_PRIVACIDADE } from './documentos-legais-historico-privacidade.ts';
import { VERSOES_TERMOS_USO } from './documentos-legais-historico-termos.ts';

export type VersaoPublicada = { documento: 'TERMOS_USO' | 'PRIVACIDADE' | 'DPA'; versao: string; hash: string; commit: string; conteudo: string };
/**
 * Ordem por documento e versão (DPA, PRIVACIDADE, TERMOS_USO), a do gerador. O texto fica em um arquivo por documento
 * (18/11/2026): o arquivo único passou de 32 KB comprimido e não cabia numa parte da entrega do B-14
 * (scripts/bloco-shell-recuperacao-b14.cjs), que não divide arquivos.
 */
export const VERSOES_PUBLICADAS: readonly VersaoPublicada[] = [...VERSOES_DPA, ...VERSOES_PRIVACIDADE, ...VERSOES_TERMOS_USO];
