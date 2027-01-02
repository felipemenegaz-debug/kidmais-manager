import { NextResponse } from "next/server";
import type { DbExecutor } from "../db/contracts.ts";
import { ipDaRequisicao } from "../acessos/http.ts";
import { registrarFalhaDeServico } from "./erros-do-servidor.ts";
import { chaveDaOrigem } from "./origem-cliente.ts";
import { CAPACIDADE_EMPRESAS_CONFIRMADAS, idDaEmpresaPublica, type CarregarEmpresasAtivas } from "./empresas-publicas.ts";

/**
 * Limite de requisições das APIs públicas de cotação/fechamento/agenda (sem sessão).
 *
 *   LEITURA → catálogo, pacotes, adicionais, agenda e cotação: 120 por minuto por origem.
 *   PEDIDO  → envio do fechamento: 10 por hora por origem e 60 por hora por endereço de empresa.
 *   IDENTIDADE → consulta de CPF, envio e recuperação de código: 20 por hora por origem (contra enumeração).
 *   Respostas a convite pelo app do freelancer: limite próprio (CONVITE_APP), fora do IDENTIDADE (teste de staging de 28/12/2026).
 *
 * Janela fixa em memória, por instância (o web roda com 1 instância; com mais, cada uma conta a sua parte).
 * Sem escrita em banco por pedido. Origem = penúltimo X-Forwarded-For no Render, conferido (lib/acessos/http.ts).
 * IPv6 conta pela rede /64 (chaveDaOrigem): trocar de endereço dentro dela não zera o limite.
 * Sem origem confiável, NUNCA o limite de um IP aplicado a todos: cada grupo conta pela empresa com teto
 * SEM_ORIGEM_FATOR vezes maior, e o PEDIDO mantém o teto por empresa.
 *
 * Empresa = chave CANÔNICA, nunca o texto bruto de `?empresa=` (revisão de 22/10, P2-R3-1: 20.000 códigos inventados
 * enchiam o mapa e todos recebiam 429). Código de empresa ATIVA conta pelo id da empresa: o registro
 * (lib/http/empresas-publicas.ts) é alimentado pelo resolvedor e por uma carga de todos os códigos ativos, feita antes de
 * cobrar um código desconhecido (no máximo uma carga por intervalo; P2-R4-1). Só código inexistente, inválido ou de
 * empresa criada depois da última carga cai no balde comum "empresa-nao-confirmada"; sem código, o endereço padrão.
 * Os baldes por IP e os demais têm capacidades separadas: nenhum dos dois esgota o outro. Os contadores de cada entidade
 * canônica (empresa, site, endereço padrão, não confirmadas) ficam JUNTOS numa entrada só, e o número de entradas é
 * dimensionado pelo registro de empresas (P2-R5-1: três grupos por empresa enchiam um mapa de chaves soltas). Nunca registra IP em log nem
 * devolve detalhe além do prazo.
 */
export type GrupoLimite = "LEITURA" | "PEDIDO" | "IDENTIDADE";
type Regra = { limite: number; janelaMs: number };
const REGRAS: Record<GrupoLimite, Regra> = {
  LEITURA: { limite: 120, janelaMs: 60_000 },
  PEDIDO: { limite: 10, janelaMs: 3_600_000 },
  IDENTIDADE: { limite: 20, janelaMs: 3_600_000 },
};
const PEDIDO_POR_EMPRESA: Regra = { limite: 60, janelaMs: 3_600_000 };
/** Cliques do site externo, por minuto: 60 por origem, 20 por origem e campanha, 300 por campanha (com ou sem origem). */
export const INGESTAO = {
  porOrigem: { limite: 60, janelaMs: 60_000 },
  porOrigemECampanha: { limite: 20, janelaMs: 60_000 },
  porCampanha: { limite: 300, janelaMs: 60_000 },
} satisfies Record<string, Regra>;
/**
 * Respostas a convite pelo app do freelancer (aceitar, recusar, sair da espera), por hora: 60 por sessão do app e 300 por origem
 * (o Wi-Fi do buffet é um IP só para a equipe toda); sem origem confiável, um teto comum 10× maior. Abrir o convite ("ver") não conta
 * aqui. Não é consulta de identidade: a sessão já existe e o servidor confere o convite contra ela, por isso fica fora do IDENTIDADE.
 */
export const CONVITE_APP = {
  porSessao: { limite: 60, janelaMs: 3_600_000 },
  porOrigem: { limite: 300, janelaMs: 3_600_000 },
} satisfies Record<string, Regra>;
/** Protocolos do botão de WhatsApp do site (162), por hora: 20 por origem e site; sem origem, 200 por site. */
const PROTOCOLO: Regra = { limite: 20, janelaMs: 3_600_000 };
export const SEM_ORIGEM_FATOR = 10;
/** Resposta da família ao buffet pelo link da visita. */
const VISITA_RESPOSTA: Regra = { limite: 30, janelaMs: 3_600_000 };
const MAXIMO_CHAVES = 20_000;
/**
 * Entradas por entidade canônica: até o dobro da capacidade do registro de empresas (o registro troca de empresas ao
 * longo de uma janela só acima do seu teto, ver empresas-publicas.ts) + endereço padrão, não confirmadas e folga.
 * Cada entrada guarda todos os contadores da entidade (os três grupos e o teto de PEDIDO por empresa).
 */
export const MAXIMO_ENTIDADES = 2 * CAPACIDADE_EMPRESAS_CONFIRMADAS + 64;

type Balde = { inicio: number; usados: number; janelaMs: number };
const vencido = (b: Balde, t: number) => t - b.inicio >= b.janelaMs;

/** Conta uma tentativa no contador `chave` de `baldes` (janela fixa); segundos até liberar, ou null. */
function contar(baldes: Map<string, Balde>, chave: string, regra: Regra, t: number): number | null {
  let balde = baldes.get(chave);
  if (!balde || vencido(balde, t)) {
    balde = { inicio: t, usados: 0, janelaMs: regra.janelaMs };
    baldes.set(chave, balde);
  }
  if (balde.usados >= regra.limite) return Math.max(1, Math.ceil((balde.inicio + regra.janelaMs - t) / 1000));
  balde.usados += 1;
  return null;
}

/** Origem como chave de limite: IPv4 inteiro, IPv6 pela rede /64. */
const redeDaOrigem = (origem: string | null) => (origem ? chaveDaOrigem(origem) : null);

export function criarLimitador(agora: () => number = Date.now, maximoEntidades = MAXIMO_ENTIDADES) {
  // Por IP (cresce com as origens; fail-closed no teto) e por entidade canônica (conjunto limitado, contadores juntos).
  const porIp = new Map<string, Balde>();
  const porEntidade = new Map<string, Map<string, Balde>>();
  const ingestao = new Map<string, Balde>();
  const protocolos = new Map<string, Balde>();
  const cadastros = new Map<string, Balde>();
  const convites = new Map<string, Balde>();
  const visitas = new Map<string, Balde>();
  /** Recusa uma chave NOVA quando o mapa está cheio mesmo depois de tirar os vencidos (fail-closed sob ataque). */
  function semEspaco<T>(mapa: Map<string, T>, maximo: number, venceu: (v: T) => boolean) {
    if (mapa.size < maximo) return false;
    for (const [k, v] of mapa) if (venceu(v)) mapa.delete(k);
    return mapa.size >= maximo;
  }
  function porOrigem(chave: string, regra: Regra): number | null {
    const t = agora();
    if (!porIp.has(chave) && semEspaco(porIp, MAXIMO_CHAVES, (b) => vencido(b, t))) return Math.ceil(regra.janelaMs / 1000);
    return contar(porIp, chave, regra, t);
  }
  function daEntidade(entidade: string, contador: string, regra: Regra): number | null {
    const t = agora();
    let baldes = porEntidade.get(entidade);
    if (!baldes) {
      if (semEspaco(porEntidade, maximoEntidades, (m) => [...m.values()].every((b) => vencido(b, t)))) return Math.ceil(regra.janelaMs / 1000);
      baldes = new Map();
      porEntidade.set(entidade, baldes);
    }
    return contar(baldes, contador, regra, t);
  }
  return {
    /** Segundos até liberar, ou null. `empresa` é chave canônica (chaveDaEmpresaPublica ou `site:<id>`), nunca texto bruto. */
    verificar(ip: string | null, grupo: GrupoLimite, empresa: string | null = null): number | null {
      const origem = redeDaOrigem(ip);
      const regra = REGRAS[grupo];
      const espera = origem
        ? porOrigem(`${grupo}:${origem}`, regra)
        : daEntidade(empresa ?? "*", `${grupo}_SEM_ORIGEM`, { ...regra, limite: regra.limite * SEM_ORIGEM_FATOR });
      if (espera !== null) return espera;
      if (grupo === "PEDIDO" && empresa) return daEntidade(empresa, "PEDIDO_EMPRESA", PEDIDO_POR_EMPRESA);
      return null;
    },
    /**
     * r2 (P2 do Astra r1): ingestão de cliques do site externo (POST sem sessão que grava um evento). Mais estrita que
     * LEITURA e num mapa próprio (nunca esgota os baldes das outras rotas): por origem, no total e por campanha; e um teto
     * por campanha que vale com ou sem origem. A campanha só entra na chave depois de validada (UUID) pela rota.
     */
    ingestao(ip: string | null, campanha: string): number | null {
      const t = agora(), origem = redeDaOrigem(ip);
      const contarIngestao = (chave: string, regra: Regra) => {
        if (!ingestao.has(chave) && semEspaco(ingestao, MAXIMO_CHAVES, (b) => vencido(b, t))) return Math.ceil(regra.janelaMs / 1000);
        return contar(ingestao, chave, regra, t);
      };
      const espera = (origem ? contarIngestao(`ip:${origem}`, INGESTAO.porOrigem) ?? contarIngestao(`ip:${origem}|${campanha}`, INGESTAO.porOrigemECampanha) : null)
        ?? contarIngestao(`campanha:${campanha}`, INGESTAO.porCampanha);
      return espera;
    },
    /** Protocolo do clique no WhatsApp do site, em mapa próprio. `site` é o id resolvido no servidor, nunca texto do pedido. */
    protocolo(ip: string | null, site: string): number | null {
      const t = agora(), origem = redeDaOrigem(ip), chave = `${origem ?? "*"}|${site}`;
      if (!protocolos.has(chave) && semEspaco(protocolos, MAXIMO_CHAVES, (b) => vencido(b, t))) return Math.ceil(PROTOCOLO.janelaMs / 1000);
      return contar(protocolos, chave, origem ? PROTOCOLO : { ...PROTOCOLO, limite: PROTOCOLO.limite * SEM_ORIGEM_FATOR }, t);
    },
    /** Pedido de cadastro do freelancer, em mapa próprio: 10 por hora por origem e 60 por hora por buffet (id obtido no servidor). */
    cadastroDeEquipe(ip: string | null, empresaId: string): number | null {
      const t = agora(), origem = redeDaOrigem(ip);
      const contarCadastro = (chave: string, regra: Regra) => {
        if (!cadastros.has(chave) && semEspaco(cadastros, MAXIMO_CHAVES, (b) => vencido(b, t))) return Math.ceil(regra.janelaMs / 1000);
        return contar(cadastros, chave, regra, t);
      };
      return (origem ? contarCadastro(`ip:${origem}`, REGRAS.PEDIDO) : null) ?? contarCadastro(`empresa:${empresaId}`, PEDIDO_POR_EMPRESA);
    },
    /**
     * Visita ao buffet pela família, em mapa próprio (não gasta a cota de pedidos de festa). PEDIDO: 10 por hora por origem e 60 por hora
     * por buffet. RESPOSTA (aceitar, trocar, cancelar, com o link): 30 por hora por origem; sem origem, 300 por hora por buffet. `empresa` é chave canônica.
     */
    visita(ip: string | null, grupo: "PEDIDO" | "RESPOSTA", empresa: string | null): number | null {
      const t = agora(), origem = redeDaOrigem(ip), casa = `${grupo}:${empresa ?? "*"}`;
      const contarVisita = (chave: string, regra: Regra) => {
        if (!visitas.has(chave) && semEspaco(visitas, MAXIMO_CHAVES, (b) => vencido(b, t))) return Math.ceil(regra.janelaMs / 1000);
        return contar(visitas, chave, regra, t);
      };
      if (grupo === "PEDIDO") return (origem ? contarVisita(`PEDIDO:ip:${origem}`, REGRAS.PEDIDO) : null) ?? contarVisita(casa, PEDIDO_POR_EMPRESA);
      return origem ? contarVisita(`RESPOSTA:ip:${origem}`, VISITA_RESPOSTA) : contarVisita(casa, { ...VISITA_RESPOSTA, limite: VISITA_RESPOSTA.limite * SEM_ORIGEM_FATOR });
    },
    /** Consulta do código de cadastro sem origem confiável: teto por buffet, e um só para todos os códigos que não valem. */
    consultaDeEquipe(empresaId: string | null): number | null {
      const t = agora(), chave = `consulta:${empresaId ?? "desconhecido"}`;
      if (!cadastros.has(chave) && semEspaco(cadastros, MAXIMO_CHAVES, (b) => vencido(b, t))) return Math.ceil(REGRAS.IDENTIDADE.janelaMs / 1000);
      return contar(cadastros, chave, { ...REGRAS.IDENTIDADE, limite: REGRAS.IDENTIDADE.limite * SEM_ORIGEM_FATOR }, t);
    },
    /**
     * Resposta a convite pelo app, em mapa próprio. `sessao` é o hash do cookie (formato já conferido), ou null. Ordem: a sessão
     * esgotada para antes de gastar a cota da origem (uma pessoa não fecha o Wi-Fi dos outros); a chave da sessão só é criada depois
     * de a origem aceitar, então cookies inventados não enchem o mapa além do teto da origem.
     */
    conviteDoApp(ip: string | null, sessao: string | null): number | null {
      const t = agora(), origem = redeDaOrigem(ip), chaveSessao = sessao ? `sessao:${sessao}` : null;
      const daSessao = chaveSessao ? convites.get(chaveSessao) : undefined;
      if (daSessao && !vencido(daSessao, t) && daSessao.usados >= CONVITE_APP.porSessao.limite)
        return Math.max(1, Math.ceil((daSessao.inicio + daSessao.janelaMs - t) / 1000));
      const chaveOrigem = origem ? `ip:${origem}` : 'sem-origem';
      const regraOrigem = origem ? CONVITE_APP.porOrigem : { ...CONVITE_APP.porOrigem, limite: CONVITE_APP.porOrigem.limite * SEM_ORIGEM_FATOR };
      // Mapa cheio: confere o espaço para todas as chaves novas antes de contar, para a recusa não gastar a cota da origem.
      // As chaves novas são contadas de novo depois da limpeza: ela pode apagar a chave vencida da própria origem, que então volta
      // a ser nova (sem isso, o mapa chegava a 20.001).
      const faltam = () => [chaveOrigem, chaveSessao].filter((k) => k !== null && !convites.has(k)).length;
      if (faltam() > 0 && convites.size + faltam() > MAXIMO_CHAVES) {
        for (const [k, b] of convites) if (vencido(b, t)) convites.delete(k);
        if (convites.size + faltam() > MAXIMO_CHAVES) return Math.ceil(CONVITE_APP.porSessao.janelaMs / 1000);
      }
      const daOrigem = contar(convites, chaveOrigem, regraOrigem, t);
      if (daOrigem !== null) return daOrigem;
      return chaveSessao ? contar(convites, chaveSessao, CONVITE_APP.porSessao, t) : null;
    },
    tamanho: () => porIp.size + porEntidade.size + ingestao.size + protocolos.size + cadastros.size + convites.size + visitas.size,
  };
}

const limitador = criarLimitador();

/** Todos os códigos de empresas ATIVAS (uma consulta; import tardio para o módulo não abrir banco ao carregar). */
const carregarEmpresasAtivas: CarregarEmpresasAtivas = async (limite) => {
  const { db } = await import("../db/postgres.ts");
  return carregarEmpresasAtivasPor(db(), limite);
};

/** A mesma carga por um executor dado (a disponibilidade pública a faz pelo executor limitado do pedido). */
export async function carregarEmpresasAtivasPor(executor: DbExecutor, limite: number) {
  return (await executor.query<{ codigo: string; id: string }>(
    "SELECT codigo, id::text AS id FROM public.empresas WHERE status = 'ATIVA' AND codigo IS NOT NULL ORDER BY codigo LIMIT $1",
    [limite],
  )).rows;
}

/** Chave canônica da empresa do endereço: null = endereço padrão; empresa ATIVA = id; o resto, um balde comum. */
export async function chaveDaEmpresaPublica(codigo: string | null, carregar: CarregarEmpresasAtivas = carregarEmpresasAtivas) {
  if (!codigo) return null;
  const empresaId = await idDaEmpresaPublica(codigo, carregar);
  return empresaId ? `empresa:${empresaId}` : "empresa-nao-confirmada";
}

/** null = segue; senão a resposta 429 pronta (no-store, Retry-After). */
export async function limitarPublico(
  request: { headers: { get(nome: string): string | null }; nextUrl?: URL; url?: string },
  grupo: GrupoLimite,
  carregar: CarregarEmpresasAtivas = carregarEmpresasAtivas,
) {
  const origem = ipDaRequisicao(request);
  const url = request.nextUrl ?? (request.url ? new URL(request.url) : null);
  const espera = limitador.verificar(origem, grupo, await chaveDaEmpresaPublica(url?.searchParams.get("empresa") || null, carregar));
  return espera === null ? null : respostaDoLimite(espera);
}

/** Consulta do código de cadastro (contra enumeração), com origem confiável: antes de ler o pedido. Sem origem, segue para limitarConsultaSemOrigem. */
export function limitarConsultaDeCadastro(request: { headers: { get(nome: string): string | null } }) {
  const origem = ipDaRequisicao(request), espera = origem ? limitador.verificar(origem, "IDENTIDADE") : null;
  return espera === null ? null : respostaDoLimite(espera);
}

/** A mesma conta sem origem confiável: por buffet. `cota` (índice em memória) só é chamada aqui; com origem, nada é carregado. */
export async function limitarConsultaSemOrigem(request: { headers: { get(nome: string): string | null } }, cota: () => Promise<string | null>) {
  if (ipDaRequisicao(request)) return null;
  const espera = limitador.consultaDeEquipe(await cota());
  return espera === null ? null : respostaDoLimite(espera);
}

/** Envio do pedido de cadastro do freelancer: por origem e por buffet (id obtido no servidor), sem gastar a cota de pedidos de festa do mesmo buffet. */
export function limitarPedidoDeCadastro(request: { headers: { get(nome: string): string | null } }, empresaId: string) {
  const espera = limitador.cadastroDeEquipe(ipDaRequisicao(request), empresaId);
  return espera === null ? null : respostaDoLimite(espera);
}

/** Pedido e resposta de visita pela família: por origem e por buffet do endereço (`?empresa=`), sem gastar a cota de pedidos de festa. */
export async function limitarVisita(request: { headers: { get(nome: string): string | null }; url: string }, grupo: "PEDIDO" | "RESPOSTA", carregar: CarregarEmpresasAtivas = carregarEmpresasAtivas) {
  const espera = limitador.visita(ipDaRequisicao(request), grupo, await chaveDaEmpresaPublica(new URL(request.url).searchParams.get("empresa") || null, carregar));
  return espera === null ? null : respostaDoLimite(espera);
}

/** Resposta a convite pelo app do freelancer (aceitar, recusar, sair): por sessão e por origem, sem gastar o IDENTIDADE. `sessao` = hash do cookie ou null. */
export function limitarRespostaDeConvite(request: { headers: { get(nome: string): string | null } }, sessao: string | null) {
  const espera = limitador.conviteDoApp(ipDaRequisicao(request), sessao);
  return espera === null ? null : respostaDoLimite(espera);
}

/** Ingestão de cliques do site externo (`campanha` já validada como UUID): null = segue; senão a mesma resposta 429. */
export function limitarIngestao(request: { headers: { get(nome: string): string | null } }, campanha: string) {
  const espera = limitador.ingestao(ipDaRequisicao(request), campanha.toLowerCase());
  return espera === null ? null : respostaDoLimite(espera);
}

/** Este clique ainda pode levar protocolo? Acima da cota o botão segue abrindo o WhatsApp, só que sem ele. */
export function protocoloPermitido(request: { headers: { get(nome: string): string | null } }, siteId: string) {
  return limitador.protocolo(ipDaRequisicao(request), siteId) === null;
}

function respostaDoLimite(espera: number) {
  return NextResponse.json(
    { ok: false, erro: "Muitas tentativas em pouco tempo. Aguarde um pouco e tente novamente.", codigo: "LIMITE_REQUISICOES" },
    { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": String(espera) } },
  );
}

/** Recusa do escopo público (endereço indisponível, catálogo sem empresa): mesmo status e código do resolvedor. */
export function respostaRecusaPublica(error: unknown) {
  const e = error as { httpStatus?: unknown; code?: unknown; message?: unknown };
  const status = typeof e?.httpStatus === "number" && e.httpStatus >= 400 && e.httpStatus < 600 ? e.httpStatus : 503;
  registrarFalhaDeServico("[Kidmais escopo público]", error, status);
  return NextResponse.json(
    { ok: false, erro: status < 500 && typeof e?.message === "string" ? e.message : "Indisponível no momento.", codigo: typeof e?.code === "string" ? e.code : "INDISPONIVEL" },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}