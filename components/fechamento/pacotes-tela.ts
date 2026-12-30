import type { Pacote } from "./data.ts";
import type { PacoteId } from "./types.ts";
import { erroConvidadosEmpresa, erroConvidadosFechamento, LIMITE_CONVIDADOS_PEDIDO_ONLINE } from "../../lib/fechamentos/convidados.ts";
import type { RegraPacoteEmpresa } from "../../lib/agenda/disponibilidade.ts";
import { CODIGO_PACOTE_LIVRE, pacoteExtraDaDona } from "../../lib/comercial/pacotes-v1.ts";

/** Código do pacote no servidor (pacotes/preços da empresa) para cada id V1 da tela (endereço atual da Kidmais). */
export const CODIGO_PACOTE: Record<string, string> = { pocket: 'POCKET', mini: 'MINI_FESTA', compacta: 'COMPACTA', essencial: 'ESSENCIAL', completa: 'COMPLETA', premium: 'PREMIUM', pizza_party_scienza: 'PIZZA_PARTY' };

/**
 * Código do pacote no servidor para o id da tela, pela MARCA da página (não valida formato nem existência: quem valida é
 * `codigoDoPacoteDaTela` no servidor, que também aceita id V1 em /b).
 * - Kidmais (endereço atual): o id V1 traduzido; extra da dona (P_…, F2) = o próprio código; outro id = undefined.
 * - Outra empresa (/b/<código>): o id da tela JÁ é o código do pacote dela (POCKET, P_9F…), vindo do servidor.
 */
export function codigoServidorDoPacoteDaMarca(kidmais: boolean, id: string): string | undefined {
    if (!id) return undefined;
    if (!kidmais) return id;
    return CODIGO_PACOTE[id] ?? (pacoteExtraDaDona(id) ? id : undefined);
}

/**
 * Caminho contrário: id da tela para o código que a agenda manda no endereço (`pacote=ESSENCIAL`). "" = sem pacote
 * (código malformado ou sob consulta): a etapa Pacote aparece normalmente. Se a empresa o vende, quem diz é o servidor.
 */
export function idDaTelaDoCodigo(kidmais: boolean, codigo: string | null): string {
    if (!codigo || !CODIGO_PACOTE_LIVRE.test(codigo)) return "";
    if (!kidmais) return codigo;
    if (codigo === "PIZZA_PARTY") return "";
    return Object.entries(CODIGO_PACOTE).find(([, c]) => c === codigo)?.[0] ?? (pacoteExtraDaDona(codigo) ? codigo : "");
}

/**
 * Pacote que segue as regras fixas da Kidmais na tela (limites, Pizza Party, textos dos sete): endereço atual e id que não
 * é extra da dona. O extra da dona (P_…, F2 09/12/2026) segue os fatos do servidor, como um pacote do /b.
 */
export function regrasKidmaisNaTela(kidmais: boolean, id: string): boolean {
    return kidmais && !pacoteExtraDaDona(id);
}

/**
 * O que /api/fechamentos/pacotes devolve por pacote vigente da empresa do endereço.
 * `disponibilidade`: dias e períodos publicados pela empresa. No endereço Kidmais vêm com a consulta por data.
 */
type PrecoData = { base: number; liquido: number; percentual: number; faturados: number; percentualDia?: number; promocao?: { nome: string; percentual: number } };

const pct = (n: number) => `${(Math.round(n * 100) / 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;

/**
 * De onde vem o desconto do cartão, depois de "Tabela R$ X · ":
 *   só o dia      → "desconto do dia de 40%"
 *   só promoção   → "Natal Kids: 15% de desconto"
 *   dia + promoção → "desconto de 50% (40% do dia + Natal Kids 15%, até o limite de 50%)"
 *   dia já no teto ou acima (regra antiga > 50%) → a promoção não soma nada: "desconto do dia de 60%"
 */
export function origemDescontoCartao(p: Pick<PrecoData, "percentual" | "percentualDia" | "promocao">): string {
  if (!p.promocao) return `desconto do dia de ${pct(p.percentual)}`;
  const dia = p.percentualDia ?? 0;
  if (!(dia > 0)) return `${p.promocao.nome}: ${pct(p.percentual)} de desconto`;
  if (p.percentual <= dia) return `desconto do dia de ${pct(p.percentual)}`;
  const limitado = p.percentual < Math.round((dia + p.promocao.percentual) * 100) / 100;
  return `desconto de ${pct(p.percentual)} (${pct(dia)} do dia + ${p.promocao.nome} ${pct(p.promocao.percentual)}${limitado ? `, até o limite de ${pct(p.percentual)}` : ""})`;
}
/** `precosPorHorario`: preço da data em cada horário configurado (agenda do cliente, consulta com `configuracoes`). */
export type FatoPacote = { precosPorHorario?: Record<string, PrecoData | null>; precoData?: PrecoData | null; precoNoMinimo?: number | null; nome: string; descricao: string | null; duracaoMinutos: number | null; convidadosMinimos: number | null; convidadosMaximos: number | null; precoMinimo: string | null; disponibilidade?: RegraPacoteEmpresa[]; comporta?: boolean; noSalao?: boolean };
export type FatosPacote = Record<string, FatoPacote>;

/** Cartão da etapa “Escolha o pacote”. `disponibilidade`/`destaque` nulos = não exibidos. */
export type PacoteExibido = { precoData?: PrecoData | null; cobrancaMinima?: { convidados: number; preco: number | null }; id: PacoteId; nome: string; preco: number | null; descricao: string; disponibilidade: string | null; destaque: string | null };

/** Pacote escolhido; `limiteCadastrado` falso = a empresa não informou o máximo de convidados. */
export type PacoteDaTela = Pacote & { limiteCadastrado: boolean };

/** Sem máximo cadastrado: o teto do pedido online, o mesmo do servidor. */
const MAXIMO_SEM_CADASTRO = LIMITE_CONVIDADOS_PEDIDO_ONLINE;

function cobrancaPublicada(fato?: FatoPacote) {
    const minimo = fato?.convidadosMinimos && fato.precoNoMinimo !== undefined
        ? { cobrancaMinima: { convidados: fato.convidadosMinimos, preco: fato.precoNoMinimo } }
        : {};
    return fato?.precoData === undefined ? minimo : { ...minimo, precoData: fato.precoData };
}

function precoDe(fato: FatoPacote) {
    return fato.precoMinimo == null ? null : Number(fato.precoMinimo);
}

/**
 * Pacotes da etapa de escolha.
 * - Kidmais (endereço atual): o catálogo atual, com nome/preço/descrição publicados quando chegam — inalterado —, e depois
 *   os pacotes extras da dona (P_…, F2 09/12/2026) só com os dados do servidor, como em /b.
 * - Outra empresa (/b/<código>): SOMENTE os pacotes que o servidor devolveu para ela, com os dados dela.
 *   Sem resposta ainda (ou falha) → null: a tela mostra carregando/erro, nunca o catálogo da Kidmais.
 */
export function pacotesExibidos(kidmais: boolean, catalogo: readonly Pacote[], fatos: FatosPacote | null): PacoteExibido[] | null {
    if (kidmais)
        return [...catalogo.map((item) => {
            const publicado = fatos?.[CODIGO_PACOTE[item.id]!];
            return {
                ...cobrancaPublicada(publicado), id: item.id, nome: publicado?.nome ?? item.nome,
                preco: publicado ? precoDe(publicado) : item.precoInicial,
                descricao: publicado ? (publicado.descricao || "Descrição não cadastrada.") : item.descricao,
                disponibilidade: item.disponibilidade, destaque: item.destaque ?? null,
            };
        }), ...exibidosDoServidor(fatos, pacoteExtraDaDona)];
    if (!fatos) return null;
    return exibidosDoServidor(fatos, () => true);
}

/**
 * Cartões só com os dados do servidor, na ordem dele (a da tela de Pacotes da empresa); o id é o código do pacote —
 * inclusive "Novo pacote" (P_…). Na Kidmais, só os extras da dona (F2), depois dos sete.
 */
function exibidosDoServidor(fatos: FatosPacote | null, incluir: (codigo: string) => boolean): PacoteExibido[] {
    return Object.entries(fatos ?? {}).filter(([codigo]) => incluir(codigo)).map(([codigo, fato]) => ({
        ...cobrancaPublicada(fato), id: codigo, nome: fato.nome, preco: precoDe(fato), descricao: fato.descricao || "Descrição não cadastrada.", disponibilidade: null, destaque: null,
    }));
}

/**
 * Pacote escolhido, para as etapas seguintes.
 * - Kidmais: o mesmo de antes (catálogo + dados publicados por cima); extra da dona (P_…, F2) = como outra empresa.
 * - Outra empresa: só se ela oferece o pacote; todos os dados vêm do servidor. Nenhum texto, regra
 *   (sob consulta, observação, buffet, horários) ou limite do catálogo da Kidmais é herdado.
 */
export function pacoteDaTela(kidmais: boolean, catalogo: readonly Pacote[], fatos: FatosPacote | null, id: string): PacoteDaTela | undefined {
    if (regrasKidmaisNaTela(kidmais, id)) {
        const base = catalogo.find((item) => item.id === id);
        if (!base) return undefined;
        const fato = fatos?.[CODIGO_PACOTE[base.id]!];
        if (!fato) return { ...base, limiteCadastrado: true };
        return {
            ...base, limiteCadastrado: true,
            nome: fato.nome,
            minPagantes: fato.convidadosMinimos ?? base.minPagantes,
            maxPagantes: fato.convidadosMaximos ?? base.maxPagantes,
            precoInicial: precoDe(fato),
            duracao: fato.duracaoMinutos == null ? "" : `${fato.duracaoMinutos} minutos`,
        };
    }
    const fato = id ? fatos?.[id] : undefined;
    if (!fato) return undefined;
    return {
        id,
        nome: fato.nome,
        precoInicial: precoDe(fato),
        minPagantes: fato.convidadosMinimos ?? 1,
        maxPagantes: fato.convidadosMaximos ?? MAXIMO_SEM_CADASTRO,
        limiteCadastrado: fato.convidadosMaximos != null,
        descricao: fato.descricao ?? "",
        disponibilidade: "",
        duracao: fato.duracaoMinutos == null ? "" : `${fato.duracaoMinutos} minutos`,
        buffet: "",
    };
}

/**
 * Regras de disponibilidade do pacote para a tela.
 * - Kidmais (endereço atual): regras publicadas para a data. Chamadores legados sem data recebem null. Extra da dona
 *   (P_…, F2): como outra empresa (o servidor manda as regras dele também sem data).
 * - Outra empresa: as regras dela para o pacote; sem dados ainda (ou pacote que ela não oferece) = [],
 *   isto é, nada disponível pela regra — nunca a regra fixa da Kidmais pelo código do pacote.
 */
export function regrasDisponibilidadeDaTela(kidmais: boolean, fatos: FatosPacote | null, id: string): RegraPacoteEmpresa[] | null {
    if (regrasKidmaisNaTela(kidmais, id)) return fatos?.[CODIGO_PACOTE[id]!]?.disponibilidade ?? null;
    return (id && fatos?.[id]?.disponibilidade) || [];
}

/**
 * S-C: por que o pacote não comporta N convidados (a mesma regra da etapa Convidados e do servidor); null = comporta.
 * Pacote desconhecido (lista ainda não chegou) = comporta: nada some por falta de dado.
 */
export function motivoNaoComporta(kidmais: boolean, catalogo: readonly Pacote[], fatos: FatosPacote | null, id: string, convidados: number): string | null {
    const pacote = pacoteDaTela(kidmais, catalogo, fatos, id);
    if (!pacote) return null;
    return regrasKidmaisNaTela(kidmais, id) ? erroConvidadosFechamento(convidados, pacote) : erroConvidadosEmpresa(convidados, pacote);
}

/** S-C: os que comportam primeiro (na ordem de antes); os demais ficam para o "ver mesmo assim". */
export function separarPorConvidados<T extends { id: string }>(itens: readonly T[], naoComporta: (id: string) => string | null) {
    const comportam: T[] = [];
    const naoComportam: Array<T & { motivo: string }> = [];
    for (const item of itens) {
        const motivo = naoComporta(item.id);
        if (motivo) naoComportam.push({ ...item, motivo });
        else comportam.push(item);
    }
    return { comportam, naoComportam };
}
