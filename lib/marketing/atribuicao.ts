import { z } from "zod";
import type { DbExecutor } from "../db/contracts.ts";
import { ambienteDoDeploy } from "../oportunidades/ambiente.ts";
import { MarketingError, naoEncontrado } from "./erros.ts";
import { CANAIS_ATENDIMENTO, CODIGO_ORIGEM, ORIGEM_DESCONHECIDA, exigirOrigemValida, type CanalAtendimento, type MetodoAtribuicao } from "./origens.ts";
import type { Utm } from "./utm.ts";

/**
 * Atribuição (085, append-only):
 *   CLIENTE    → primeira origem do cliente = primeira linha registrada para ele (correções formam a cadeia);
 *   FECHAMENTO → origem DESTA negociação (cliente antigo pode voltar por outra campanha);
 *   CONTATO    → origem do pedido captado/registrado.
 * Contrato herda a da negociação pelo vínculo existente (contratos.fechamento_id): nada é copiado para contrato.
 * Correção desativa a vigente e insere outra com `substitui_id` e motivo; o histórico inteiro continua legível.
 */
export const ALVOS = ["CLIENTE", "FECHAMENTO", "CONTATO"] as const;
export type AlvoAtribuicao = (typeof ALVOS)[number];

export type Atribuicao = {
  id: string; alvoTipo: AlvoAtribuicao; alvoId: string; origemCodigo: string; canalAtendimento: CanalAtendimento | null;
  campanhaId: string | null; campanhaNome: string | null; metodo: MetodoAtribuicao; detalhe: string | null; utm: Utm;
  contatoId: string | null; vigente: boolean; substituiId: string | null; motivo: string | null;
  registradoPor: string | null; registradoPorNome: string | null; registradoEm: string; substituidaEm: string | null;
};

type Linha = {
  id: string; alvo_tipo: AlvoAtribuicao; alvo_id: string; origem_codigo: string; canal_atendimento: CanalAtendimento | null; campanha_id: string | null;
  campanha_nome: string | null; metodo: MetodoAtribuicao; detalhe: string | null; utm: Utm; contato_id: string | null; vigente: boolean;
  substitui_id: string | null; motivo: string | null; registrado_por: string | null; registrado_por_nome: string | null; registrado_em: string;
  substituida_em: string | null;
};

const SELECT = `SELECT a.id::text, a.alvo_tipo, a.alvo_id::text, a.origem_codigo, a.canal_atendimento, a.campanha_id::text, c.nome AS campanha_nome,
    a.metodo, a.detalhe, a.utm, a.contato_id::text, a.vigente, a.substitui_id::text, a.motivo, a.registrado_por::text,
    u.nome AS registrado_por_nome, a.registrado_em::text, a.substituida_em::text
  FROM marketing_atribuicoes a
  LEFT JOIN marketing_campanhas c ON c.id = a.campanha_id AND c.empresa_id = a.empresa_id
  LEFT JOIN usuarios_administrativos u ON u.id = a.registrado_por`;

function mapear(l: Linha): Atribuicao {
  return {
    id: l.id, alvoTipo: l.alvo_tipo, alvoId: l.alvo_id, origemCodigo: l.origem_codigo, canalAtendimento: l.canal_atendimento,
    campanhaId: l.campanha_id, campanhaNome: l.campanha_nome, metodo: l.metodo, detalhe: l.detalhe, utm: l.utm ?? {},
    contatoId: l.contato_id, vigente: l.vigente, substituiId: l.substitui_id, motivo: l.motivo, registradoPor: l.registrado_por,
    registradoPorNome: l.registrado_por_nome, registradoEm: l.registrado_em, substituidaEm: l.substituida_em,
  };
}

export type NovaAtribuicao = {
  alvoTipo: AlvoAtribuicao; alvoId: string; origemCodigo: string; canalAtendimento?: CanalAtendimento | null;
  campanhaId?: string | null; metodo: MetodoAtribuicao; detalhe?: string | null; utm?: Utm; contatoId?: string | null;
  registradoPor?: string | null;
};

/**
 * Confere que o alvo é da empresa ANTES de qualquer leitura ou escrita de atribuições (o gatilho da 085 confere de novo).
 * Alvo CONTATO: o MESMO corte de ambiente do detalhe do Marketing (contatos.ts, CORTE_AMBIENTE_WALLE, e
 * `exigirContatoEditavel`): cartão do Wall-e de outro ambiente é alvo inexistente (404 igual ao de outra empresa).
 */
export async function exigirAlvoDaEmpresa(
  tx: DbExecutor, empresaId: string, alvoTipo: AlvoAtribuicao, alvoId: string, ambiente: string | null = ambienteDoDeploy(),
) {
  const tabela = alvoTipo === "CLIENTE" ? "clientes" : alvoTipo === "FECHAMENTO" ? "fechamentos" : "marketing_contatos";
  const r = await tx.query<{ ok: boolean }>(`SELECT true AS ok FROM ${tabela} WHERE id = $1::uuid AND empresa_id = $2::uuid`, [alvoId, empresaId]);
  if (r.rows.length !== 1) naoEncontrado();
  if (alvoTipo === "CONTATO" && await tabelaAnonimizacaoExiste(tx)) {
    const outro = await tx.query<{ ok: boolean }>(
      "SELECT EXISTS (SELECT 1 FROM whatsapp_atendimento_oportunidades wo WHERE wo.contato_id = $1::uuid AND wo.ambiente IS DISTINCT FROM $2::text) AS ok",
      [alvoId, ambiente]);
    if (outro.rows[0]?.ok) naoEncontrado();
  }
}

/** Limite operacional da busca pela origem na cadeia de correções; a busca que para nele sem chegar à origem OCULTA. */
export const LIMITE_CADEIA_ATRIBUICAO = 100;

/** O ambiente do deploy como literal SQL: só os valores de `ambienteDoDeploy` (staging, production ou nenhum). */
function literalAmbiente(ambiente: string | null) {
  if (ambiente === null) return "NULL::text";
  if (ambiente !== "staging" && ambiente !== "production") throw new Error("Ambiente do deploy inválido.");
  return `'${ambiente}'::text`;
}

/** "TODOS": (a) + (b) + (c). "INACESSIVEL": só (b) outro ambiente e (c) procedência não comprovada. */
export type MotivosOcultacao = "TODOS" | "INACESSIVEL";

/** Motivos (b) e (c): a atribuição não é devolvida com campanha nem textos a NINGUÉM, nem na revisão de privacidade. */
export const sqlAtribuicaoInacessivel = (id: string, ambiente: string | null = ambienteDoDeploy(), com132 = true) =>
  sqlAtribuicaoOculta(id, ambiente, "INACESSIVEL", com132);

/**
 * Regra ÚNICA de visibilidade de uma atribuição pela ORIGEM: decide, pelo id da atribuição, se ela está ligada a cartão do
 * Wall-e NÃO VISÍVEL nesta leitura — anonimizado a pedido do titular (132) OU de OUTRO ambiente (staging x production na
 * mesma base; rodada 6). Percorre a CADEIA de correções (`substitui_id`, recursiva, com detecção de ciclo pelo id) e, em
 * cada elo, reconhece o cartão:
 *   - pelo contato que registrou a atribuição (`contato_id`) — inclusive a atribuição CLIENTE registrada por um cartão
 *     não visível e herdada pela primeira negociação, ou vista pelo detalhe de OUTRO cartão do mesmo cliente;
 *   - pelo alvo CONTATO;
 *   - pelo alvo FECHAMENTO, via o cartão vinculado à negociação (`marketing_contatos.fechamento_id`), mesmo com
 *     `contato_id` nulo (correção manual).
 * Falha fechada: a busca que termina sem provar a origem (ciclo, elo ausente ou mais de LIMITE_CADEIA_ATRIBUICAO elos)
 * também oculta.
 * Oculta ⇒ fora da revisão de privacidade, sem campanha (id e nome) e sem textos livres (motivo, detalhe, UTM); ficam
 * origem, canal, método e datas, e a oportunidade continua contando. Leitores: histórico/trilha
 * (`lerAtribuicoesVisiveis`), conversão por campanha (atribuição efetiva e correções), painel legado (metricas.ts),
 * lista e detalhe de contatos (contatos.ts) e fila comercial/MCP do follow-up (fila-comercial.ts).
 * `id`: expressão SQL do id da atribuição (pode ser nula: ⇒ false). `ambiente`: o do deploy. `com132`: a tabela dos
 * cartões existe nesta base; sem ela (false) só a cadeia é verificada (motivo c), sem citar a tabela.
 */
export function sqlAtribuicaoOculta(id: string, ambiente: string | null = ambienteDoDeploy(), motivos: MotivosOcultacao = "TODOS", com132 = true) {
  // Foco r2 (P1): os três motivos são distintos. (a) cartão do ambiente ATUAL anonimizado — o único que a revisão de
  // privacidade (Gestão) pode abrir; (b) cartão de OUTRO ambiente e (c) procedência não comprovada — nunca devolvidos.
  const cartaoNaoVisivel = motivos === "TODOS"
    ? `(wan.anonimizado_em IS NOT NULL OR wan.ambiente IS DISTINCT FROM ${literalAmbiente(ambiente)})`
    : `wan.ambiente IS DISTINCT FROM ${literalAmbiente(ambiente)}`;
  // Focal r3 (P1): a cadeia (motivo c, limite e falha fechada) é verificada em marketing_atribuicoes mesmo sem a 132;
  // só a consulta aos cartões (motivos a e b) depende da existência da tabela.
  const cartoes = !com132 ? "" : `
      OR EXISTS (SELECT 1 FROM cadeia_an ca JOIN whatsapp_atendimento_oportunidades wan
             ON ${cartaoNaoVisivel} AND (
          wan.contato_id = ca.contato_id
          OR (ca.alvo_tipo = 'CONTATO' AND wan.contato_id = ca.alvo_id)
          OR (ca.alvo_tipo = 'FECHAMENTO' AND wan.contato_id IN (SELECT kan.id FROM marketing_contatos kan
                WHERE kan.empresa_id = ca.empresa_id AND kan.fechamento_id = ca.alvo_id))))`;
  return `EXISTS (WITH RECURSIVE cadeia_an AS (
      SELECT c0.id, c0.empresa_id, c0.contato_id, c0.alvo_tipo, c0.alvo_id, c0.substitui_id, 1 AS passo, ARRAY[c0.id] AS caminho
        FROM marketing_atribuicoes c0 WHERE c0.id = ${id}
      UNION ALL
      SELECT cs.id, cs.empresa_id, cs.contato_id, cs.alvo_tipo, cs.alvo_id, cs.substitui_id, ca.passo + 1, ca.caminho || cs.id
        FROM marketing_atribuicoes cs JOIN cadeia_an ca ON cs.id = ca.substitui_id AND cs.empresa_id = ca.empresa_id
       WHERE ca.passo < ${LIMITE_CADEIA_ATRIBUICAO} AND cs.id <> ALL (ca.caminho))
    SELECT 1 WHERE EXISTS (SELECT 1 FROM cadeia_an) AND (
      -- Origem não provada (nenhum elo sem anterior): falha fechada.
      NOT EXISTS (SELECT 1 FROM cadeia_an co WHERE co.substitui_id IS NULL)${cartoes}))`;
}

/**
 * Seleção de cartões VISÍVEIS, comum à lista de contatos, à conversão por campanha e ao painel legado (metricas.ts):
 * cartão do Wall-e de OUTRO ambiente (staging x production na mesma base) não existe para a leitura. `parametro`: o
 * ambiente do deploy (ambienteDoDeploy). Devolve um trecho " AND NOT EXISTS (...)".
 */
export const sqlCorteAmbienteCartao = (alias: string, parametro: string) =>
  ` AND NOT EXISTS (SELECT 1 FROM whatsapp_atendimento_oportunidades wo WHERE wo.contato_id = ${alias}.id AND wo.ambiente IS DISTINCT FROM ${parametro}::text)`;

/** Cartão do Wall-e anonimizado a pedido do titular (132), pelo id do cartão (pode ser nulo: ⇒ false). */
export const sqlCartaoAnonimizado = (contato: string) =>
  `EXISTS (SELECT 1 FROM whatsapp_atendimento_oportunidades wa WHERE wa.contato_id = ${contato} AND wa.anonimizado_em IS NOT NULL)`;

/** A mesma regra, com a atribuição no alias `a` de marketing_atribuicoes (histórico e trilha). */
export function sqlAtribuicaoLigadaAAnonimizado(a = "a", ambiente: string | null = ambienteDoDeploy()) {
  return sqlAtribuicaoOculta(`${a}.id`, ambiente);
}

/** Corte aplicado a uma atribuição oculta: sem campanha e sem textos livres da equipe. */
export const cortarAtribuicao = (a: Atribuicao): Atribuicao => ({ ...a, motivo: null, detalhe: null, utm: {}, campanhaId: null, campanhaNome: null });

/** Ids, entre `ids`, das atribuições ocultas pela regra única (sem a 132: nenhum), por qualquer dos três motivos. */
export async function atribuicoesOcultas(tx: DbExecutor, empresaId: string, ids: readonly string[]): Promise<Set<string>> {
  return (await classificarAtribuicoes(tx, empresaId, ids)).ocultas;
}

/**
 * Foco r2 (P1): `ocultas` = qualquer motivo; `inacessiveis` = só (b) outro ambiente e (c) procedência não comprovada,
 * que a revisão de privacidade NÃO abre. Focal r3 (P1): sem a 132 não há cartão (nem a nem b), mas a cadeia (c) é
 * verificada do mesmo jeito.
 */
export async function classificarAtribuicoes(tx: DbExecutor, empresaId: string, ids: readonly string[], ambiente: string | null = ambienteDoDeploy()) {
  const vazio = { ocultas: new Set<string>(), inacessiveis: new Set<string>() };
  if (!ids.length) return vazio;
  const com132 = await tabelaAnonimizacaoExiste(tx);
  const r = await tx.query<{ id: string; oculta: boolean; inacessivel: boolean }>(
    `SELECT a.id::text, ${sqlAtribuicaoOculta("a.id", ambiente, "TODOS", com132)} AS oculta, ${sqlAtribuicaoInacessivel("a.id", ambiente, com132)} AS inacessivel
       FROM marketing_atribuicoes a WHERE a.empresa_id = $1::uuid AND a.id = ANY($2::uuid[])`,
    [empresaId, [...ids]]);
  for (const x of r.rows) {
    if (x.oculta || x.inacessivel) vazio.ocultas.add(x.id);
    if (x.inacessivel) vazio.inacessiveis.add(x.id);
  }
  return vazio;
}

export async function atribuicaoVigente(tx: DbExecutor, empresaId: string, alvoTipo: AlvoAtribuicao, alvoId: string) {
  const r = await tx.query<Linha>(`${SELECT} WHERE a.empresa_id = $1::uuid AND a.alvo_tipo = $2 AND a.alvo_id = $3::uuid AND a.vigente`, [empresaId, alvoTipo, alvoId]);
  return r.rows[0] ? mapear(r.rows[0]) : null;
}

export async function historicoAtribuicao(tx: DbExecutor, empresaId: string, alvoTipo: AlvoAtribuicao, alvoId: string) {
  const r = await tx.query<Linha>(
    `${SELECT} WHERE a.empresa_id = $1::uuid AND a.alvo_tipo = $2 AND a.alvo_id = $3::uuid ORDER BY a.registrado_em, a.id`,
    [empresaId, alvoTipo, alvoId],
  );
  return r.rows.map(mapear);
}

/**
 * Visibilidade do histórico de atribuições ligado a cartão do Wall-e anonimizado a pedido do titular (132): a MESMA
 * regra do detalhe de Marketing (contatos.ts, detalheContato) e da trilha da conversão (`sqlAtribuicaoLigadaAAnonimizado`).
 * Fora da revisão de privacidade (Gestão), cada atribuição do alvo anonimizado — e cada atribuição ligada a um cartão
 * anonimizado pela regra única — sai sem os textos livres da equipe (motivo, detalhe, UTM) e sem a campanha (id e nome);
 * ficam origem, canal, método e datas. Alvo CONTATO de outro ambiente: inexistente (`exigirAlvoDaEmpresa`).
 * Alvo anonimizado: o próprio CONTATO, ou a NEGOCIAÇÃO vinculada a um cartão anonimizado. `somenteLeitura`: o contato
 * anonimizado não aceita nova origem nem correção (a mesma trava de `exigirContatoEditavel`), nem para a Gestão.
 * Este corte é da LEITURA de atribuições: vale para qualquer tela que a chame, não só para a conversão por campanha.
 */
export async function lerAtribuicoesVisiveis(
  tx: DbExecutor, empresaId: string, alvoTipo: AlvoAtribuicao, alvoId: string, opcoes: { revisarPrivacidade: boolean },
) {
  await exigirAlvoDaEmpresa(tx, empresaId, alvoTipo, alvoId);
  const historico = await historicoAtribuicao(tx, empresaId, alvoTipo, alvoId);
  const vigenteBruta = historico.find((a) => a.vigente) ?? null;
  // Sem origem própria, a primeira negociação do cliente conta no painel pela origem do cliente.
  const herdadaBruta = alvoTipo === "FECHAMENTO" && !vigenteBruta ? await origemHerdadaDoCliente(tx, empresaId, alvoId) : null;
  const ids = [...historico, ...(herdadaBruta ? [herdadaBruta] : [])].map((a) => a.id);
  // Sem a 132 (base antiga) não existe anonimização do Wall-e: nada a cortar, e a consulta não pode citar a tabela.
  // Foco r2 (P1): o alvo anonimizado é separado pelo ambiente do cartão — (a) do ambiente atual, que a revisão abre, e
  // (b) de outro ambiente, que ninguém recebe.
  const ambiente = ambienteDoDeploy();
  const r = !(await tabelaAnonimizacaoExiste(tx)) ? { rows: [] as { alvo: boolean; outro: boolean }[] } : await tx.query<{ alvo: boolean; outro: boolean }>(
    `WITH cartoes AS (
       SELECT wa.anonimizado_em, wa.ambiente FROM whatsapp_atendimento_oportunidades wa
        WHERE wa.anonimizado_em IS NOT NULL AND CASE $2::text
              WHEN 'CONTATO' THEN wa.contato_id = $3::uuid
              WHEN 'FECHAMENTO' THEN wa.contato_id IN (SELECT k.id FROM marketing_contatos k WHERE k.empresa_id = $1::uuid AND k.fechamento_id = $3::uuid)
              ELSE false END)
     SELECT EXISTS (SELECT 1 FROM cartoes) AS alvo, EXISTS (SELECT 1 FROM cartoes WHERE ambiente IS DISTINCT FROM $4::text) AS outro`,
    [empresaId, alvoTipo, alvoId, ambiente],
  );
  const alvoAnonimizado = r.rows[0]?.alvo === true;
  const alvoDeOutroAmbiente = r.rows[0]?.outro === true;
  const { ocultas: ligadas, inacessiveis } = await classificarAtribuicoes(tx, empresaId, ids, ambiente);
  // A revisão de privacidade abre só o motivo (a); (b) e (c) ficam cortados para todos.
  const cortar = (a: Atribuicao): Atribuicao =>
    alvoDeOutroAmbiente || inacessiveis.has(a.id) || (!opcoes.revisarPrivacidade && (alvoAnonimizado || ligadas.has(a.id))) ? cortarAtribuicao(a) : a;
  return {
    historico: historico.map(cortar),
    vigente: vigenteBruta ? cortar(vigenteBruta) : null,
    herdadaDoCliente: herdadaBruta ? cortar(herdadaBruta) : null,
    alvoAnonimizado,
    /** Contato anonimizado não aceita nova origem nem correção, nem para a Gestão (a trava de `exigirContatoEditavel`). */
    somenteLeitura: alvoTipo === "CONTATO" && alvoAnonimizado,
  };
}

/** A tabela dos cartões do Wall-e (132) existe nesta base? Sem ela não há cartão de outro ambiente nem anonimização. */
export async function tabelaAnonimizacaoExiste(tx: DbExecutor) {
  const r = await tx.query<{ ok: boolean }>("SELECT to_regclass('public.whatsapp_atendimento_oportunidades') IS NOT NULL AS ok");
  return r.rows[0]?.ok === true;
}

/**
 * Trava de escrita: contato anonimizado a pedido do titular é só leitura (409), a mesma de `exigirContatoEditavel`.
 * Astra r11 (P2): o cartão é travado (FOR UPDATE) ANTES de ler anonimizado_em, como em clienteDoAlvo, contatos.ts e
 * vincularContatoNegociacao. Ordem das travas: cartão do contato primeiro, depois atribuição/ação; a anonimização trava
 * conversa → telefone → cartão e só então conta os resíduos. Uma espera a outra: a escrita depois da anonimização é
 * recusada; a anterior entra nos resíduos.
 */
export async function exigirAlvoEditavel(tx: DbExecutor, empresaId: string, alvoTipo: AlvoAtribuicao, alvoId: string) {
  if (alvoTipo !== "CONTATO") return;
  await tx.query("SELECT 1 FROM marketing_contatos WHERE id = $1::uuid AND empresa_id = $2::uuid FOR UPDATE", [alvoId, empresaId]);
  if (!(await tabelaAnonimizacaoExiste(tx))) return;
  const r = await tx.query<{ ok: boolean }>(
    "SELECT EXISTS (SELECT 1 FROM whatsapp_atendimento_oportunidades WHERE contato_id = $1::uuid AND anonimizado_em IS NOT NULL) AS ok", [alvoId]);
  if (r.rows[0]?.ok) throw new MarketingError("MARKETING_CONTATO_ANONIMIZADO", "Este contato foi anonimizado a pedido do titular e não pode ser alterado.", 409);
}

/** Primeira origem do cliente = a primeira linha (sem `substitui_id`) e, se corrigida, a vigente da cadeia. */
export async function primeiraOrigemCliente(tx: DbExecutor, empresaId: string, clienteId: string) {
  return atribuicaoVigente(tx, empresaId, "CLIENTE", clienteId);
}

/**
 * Origem com que a negociação `f` conta no painel (decisão de Felipe, 30/10/2026): a PRÓPRIA vigente; sem ela, e só
 * quando `f` é a primeira negociação do cliente (iniciado_em, id), a primeira origem do cliente — exceto DESCONHECIDA,
 * que é ausência de evidência. Negociações seguintes sem origem própria continuam "Origem não registrada" (cliente
 * antigo pode voltar por outra campanha). Nada é gravado: a herança é lida na hora e some quando a negociação ganha
 * origem própria. Uso: `LEFT JOIN LATERAL (${SQL_ORIGEM_NEGOCIACAO}) a ON true` com a negociação no alias `f`.
 */
export const SQL_ORIGEM_NEGOCIACAO = `SELECT x.id, x.campanha_id, x.origem_codigo, x.herdada FROM (
    SELECT a0.id, a0.campanha_id, a0.origem_codigo, false AS herdada FROM marketing_atribuicoes a0
     WHERE a0.empresa_id = f.empresa_id AND a0.alvo_tipo = 'FECHAMENTO' AND a0.alvo_id = f.id AND a0.vigente
    UNION ALL
    SELECT a1.id, a1.campanha_id, a1.origem_codigo, true FROM marketing_atribuicoes a1
     WHERE a1.empresa_id = f.empresa_id AND a1.alvo_tipo = 'CLIENTE' AND a1.alvo_id = f.cliente_id AND a1.vigente
       AND a1.origem_codigo <> '${ORIGEM_DESCONHECIDA}'
       AND NOT EXISTS (SELECT 1 FROM fechamentos f0 WHERE f0.empresa_id = f.empresa_id AND f0.cliente_id = f.cliente_id
                        AND (f0.iniciado_em, f0.id) < (f.iniciado_em, f.id))
  ) x ORDER BY x.herdada LIMIT 1`;

/**
 * Atribuição EFETIVA da oportunidade (decisão de Felipe, 03/12/2026: uma campanha de entrada por oportunidade, 100% do
 * crédito). Oportunidade = negociação `f` e o contato `k` vinculado a ela (`marketing_contatos.fechamento_id` é único),
 * ou o contato sozinho, ou a negociação sozinha. Ordem:
 *   1. a da negociação (SQL_ORIGEM_NEGOCIACAO: própria ou, na primeira negociação, a herdada do cliente);
 *   2. sem ela, a vigente do contato;
 *   3. sem nenhuma, contato que chegou pelo WhatsApp conta como origem DESCONHECIDA, canal WhatsApp — só na LEITURA
 *      (nada é gravado).
 * Contato e contrato da mesma oportunidade passam pela MESMA regra: nunca caem em campanhas diferentes. Uso:
 * `LEFT JOIN LATERAL (${SQL_ATRIBUICAO_OPORTUNIDADE}) a ON true`, com `f` e `k` (ambos podem ser nulos no LEFT JOIN).
 * Colunas: atribuicao_id, campanha_id, origem_codigo, canal_atendimento, fonte (NEGOCIACAO | CLIENTE_HERDADA | CONTATO |
 * WHATSAPP_SEM_ATRIBUICAO).
 */
export const SQL_ATRIBUICAO_OPORTUNIDADE = `SELECT y.atribuicao_id, y.campanha_id, y.origem_codigo, y.canal_atendimento, y.fonte FROM (
    SELECT n.id AS atribuicao_id, n.campanha_id, n.origem_codigo, an.canal_atendimento,
           CASE WHEN n.herdada THEN 'CLIENTE_HERDADA' ELSE 'NEGOCIACAO' END AS fonte, 1 AS ordem
      FROM (${SQL_ORIGEM_NEGOCIACAO}) n JOIN marketing_atribuicoes an ON an.id = n.id
    UNION ALL
    SELECT ak.id, ak.campanha_id, ak.origem_codigo, ak.canal_atendimento, 'CONTATO', 2 FROM marketing_atribuicoes ak
     WHERE ak.empresa_id = k.empresa_id AND ak.alvo_tipo = 'CONTATO' AND ak.alvo_id = k.id AND ak.vigente
    UNION ALL
    SELECT NULL::uuid, NULL::uuid, '${ORIGEM_DESCONHECIDA}', 'WHATSAPP', 'WHATSAPP_SEM_ATRIBUICAO', 3 WHERE k.canal_atendimento = 'WHATSAPP'
  ) y ORDER BY y.ordem LIMIT 1`;

/**
 * Atribuição efetiva da oportunidade (SQL_ATRIBUICAO_OPORTUNIDADE, mesmos aliases `k` e `f`) já com a regra de
 * visibilidade aplicada, comum à conversão por campanha e ao painel legado: o cartão da oportunidade anonimizado OU a
 * atribuição efetiva com origem não visível (sqlAtribuicaoOculta: cartão anonimizado ou de outro ambiente, inclusive a herdada do cliente) ⇒
 * `campanha_id` NULL e `oculta` true. A oportunidade continua contando, pela origem, em linha sem campanha.
 */
export const sqlAtribuicaoOportunidadeVisivelCom132 = (ambiente: string | null = ambienteDoDeploy()) => `SELECT v.atribuicao_id, CASE WHEN v.oculta THEN NULL ELSE v.campanha_id END AS campanha_id,
       v.origem_codigo, v.canal_atendimento, v.fonte, v.oculta FROM (
    SELECT y.atribuicao_id, y.campanha_id, y.origem_codigo, y.canal_atendimento, y.fonte,
           (coalesce(${sqlCartaoAnonimizado("k.id")}, false) OR (y.atribuicao_id IS NOT NULL AND ${sqlAtribuicaoOculta("y.atribuicao_id", ambiente)})) AS oculta
      FROM (${SQL_ATRIBUICAO_OPORTUNIDADE}) y) v`;

/**
 * Base sem a 132 (sem cartões do Wall-e): as mesmas colunas da versão visível, sem citar a tabela. Focal r3 (P1): a
 * cadeia sem origem comprovada (motivo c) oculta a campanha também aqui; cartão anonimizado ou de outro ambiente não existe.
 */
export const SQL_ATRIBUICAO_OPORTUNIDADE_SEM_132 = `SELECT v.atribuicao_id, CASE WHEN v.oculta THEN NULL ELSE v.campanha_id END AS campanha_id,
       v.origem_codigo, v.canal_atendimento, v.fonte, v.oculta FROM (
    SELECT y.atribuicao_id, y.campanha_id, y.origem_codigo, y.canal_atendimento, y.fonte,
           (y.atribuicao_id IS NOT NULL AND ${sqlAtribuicaoOculta("y.atribuicao_id", null, "TODOS", false)}) AS oculta
      FROM (${SQL_ATRIBUICAO_OPORTUNIDADE}) y) v`;

/** A atribuição visível que serve a ESTA base: com a 132, a regra inteira; sem ela, só o corte da cadeia (motivo c). */
export const sqlAtribuicaoOportunidadeVisivel = (com132: boolean, ambiente: string | null = ambienteDoDeploy()) =>
  (com132 ? sqlAtribuicaoOportunidadeVisivelCom132(ambiente) : SQL_ATRIBUICAO_OPORTUNIDADE_SEM_132);

/**
 * Unidade EFETIVA da oportunidade (Astra r9), a mesma em todo relatório da frente que filtra por unidade (painel de
 * Marketing e conversão por campanha, com o detalhe e o MCP que leem a conversão): a da negociação `f`; sem negociação ou
 * com a negociação sem unidade (NULL = toda a empresa), a do contato `k` vinculado. Mesmos aliases da atribuição efetiva.
 */
export const sqlUnidadeEfetivaOportunidade = (f = "f", k = "k") => `coalesce(${f}.estabelecimento_id, ${k}.estabelecimento_id)`;
/** Filtro de unidade sobre a unidade efetiva (`parametro` NULL = todas as unidades). */
export const sqlFiltroUnidadeOportunidade = (parametro: string, f = "f", k = "k") =>
  `(${parametro}::uuid IS NULL OR ${sqlUnidadeEfetivaOportunidade(f, k)} = ${parametro}::uuid)`;

/** Origem do cliente que a negociação herda no painel (sem origem própria e primeira do cliente); senão `null`. */
export async function origemHerdadaDoCliente(tx: DbExecutor, empresaId: string, fechamentoId: string) {
  const r = await tx.query<{ id: string; herdada: boolean }>(
    `SELECT a.id::text, a.herdada FROM fechamentos f CROSS JOIN LATERAL (${SQL_ORIGEM_NEGOCIACAO}) a WHERE f.id = $1::uuid AND f.empresa_id = $2::uuid`,
    [fechamentoId, empresaId],
  );
  const linha = r.rows[0];
  if (!linha?.herdada) return null;
  const todas = await tx.query<Linha>(`${SELECT} WHERE a.id = $1::uuid AND a.empresa_id = $2::uuid`, [linha.id, empresaId]);
  return todas.rows[0] ? mapear(todas.rows[0]) : null;
}

/** Insere a primeira atribuição do alvo. Já existindo vigente: devolve `null` (quem chama decide se corrige). */
export async function registrarSeAusente(tx: DbExecutor, empresaId: string, nova: NovaAtribuicao): Promise<Atribuicao | null> {
  const r = await tx.query<{ id: string }>(
    `INSERT INTO marketing_atribuicoes (empresa_id, alvo_tipo, alvo_id, origem_codigo, canal_atendimento, campanha_id, metodo, detalhe, utm, contato_id, registrado_por)
     VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6::uuid, $7, $8, $9::jsonb, $10::uuid, $11::uuid)
     ON CONFLICT (empresa_id, alvo_tipo, alvo_id) WHERE vigente DO NOTHING
     RETURNING id::text`,
    [empresaId, nova.alvoTipo, nova.alvoId, nova.origemCodigo, nova.canalAtendimento ?? null, nova.campanhaId ?? null, nova.metodo,
      nova.detalhe ?? null, JSON.stringify(nova.utm ?? {}), nova.contatoId ?? null, nova.registradoPor ?? null],
  );
  if (r.rows.length === 0) return null;
  return atribuicaoVigente(tx, empresaId, nova.alvoTipo, nova.alvoId);
}

/** Correção rastreável: trava a vigente, desativa e insere a nova apontando para ela. */
export async function corrigirAtribuicao(tx: DbExecutor, empresaId: string, nova: NovaAtribuicao & { motivo: string; idEsperado: string }) {
  const atual = await tx.query<{ id: string }>(
    `SELECT id::text FROM marketing_atribuicoes WHERE empresa_id = $1::uuid AND alvo_tipo = $2 AND alvo_id = $3::uuid AND vigente FOR UPDATE`,
    [empresaId, nova.alvoTipo, nova.alvoId],
  );
  if (atual.rows.length !== 1 || atual.rows[0].id !== nova.idEsperado) {
    throw new MarketingError("MARKETING_CONFLITO", "A origem foi alterada por outra pessoa. Recarregue antes de corrigir.", 409);
  }
  await tx.query(
    `UPDATE marketing_atribuicoes SET vigente = false, substituida_em = clock_timestamp() WHERE id = $1::uuid AND vigente`,
    [nova.idEsperado],
  );
  const r = await tx.query<{ id: string }>(
    `INSERT INTO marketing_atribuicoes (empresa_id, alvo_tipo, alvo_id, origem_codigo, canal_atendimento, campanha_id, metodo, detalhe, utm, contato_id,
       substitui_id, motivo, registrado_por)
     VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6::uuid, $7, $8, $9::jsonb, $10::uuid, $11::uuid, $12, $13::uuid)
     RETURNING id::text`,
    [empresaId, nova.alvoTipo, nova.alvoId, nova.origemCodigo, nova.canalAtendimento ?? null, nova.campanhaId ?? null, nova.metodo,
      nova.detalhe ?? null, JSON.stringify(nova.utm ?? {}), nova.contatoId ?? null, nova.idEsperado, nova.motivo.trim(), nova.registradoPor ?? null],
  );
  return { id: r.rows[0].id };
}

// ---------------------------------------------------------------------------------------------------------------
// Origem manual (CRM): registrar a primeira ou corrigir a vigente.
// ---------------------------------------------------------------------------------------------------------------
export const esquemaOrigemManual = z.object({
  alvoTipo: z.enum(ALVOS),
  alvoId: z.string().uuid(),
  origemCodigo: z.string().regex(CODIGO_ORIGEM),
  canalAtendimento: z.enum(CANAIS_ATENDIMENTO).nullable().optional(),
  campanhaId: z.string().uuid().nullable().optional(),
  detalhe: z.string().trim().max(200).nullable().optional(),
  /** Presente = correção da vigente com este id (motivo obrigatório). */
  corrigeId: z.string().uuid().nullable().optional(),
  motivo: z.string().trim().max(300).nullable().optional(),
}).strict();
export type OrigemManual = z.infer<typeof esquemaOrigemManual>;

async function exigirCampanhaDaEmpresa(tx: DbExecutor, empresaId: string, campanhaId: string | null | undefined) {
  if (!campanhaId) return null;
  const r = await tx.query<{ id: string }>(`SELECT id::text FROM marketing_campanhas WHERE id = $1::uuid AND empresa_id = $2::uuid`, [campanhaId, empresaId]);
  if (r.rows.length !== 1) throw new MarketingError("MARKETING_CAMPANHA_INVALIDA", "Campanha não encontrada nesta empresa.", 404);
  return r.rows[0].id;
}

export async function registrarOrigemManual(tx: DbExecutor, empresaId: string, usuarioId: string, input: OrigemManual) {
  await exigirAlvoDaEmpresa(tx, empresaId, input.alvoTipo, input.alvoId);
  await exigirAlvoEditavel(tx, empresaId, input.alvoTipo, input.alvoId);
  const corrigindo = Boolean(input.corrigeId);
  await exigirOrigemValida(tx, empresaId, input.origemCodigo, { permitirInativa: corrigindo });
  const campanhaId = await exigirCampanhaDaEmpresa(tx, empresaId, input.campanhaId);
  const nova: NovaAtribuicao = {
    alvoTipo: input.alvoTipo, alvoId: input.alvoId, origemCodigo: input.origemCodigo, canalAtendimento: input.canalAtendimento ?? null,
    campanhaId, metodo: "INFORMADO", detalhe: input.detalhe || null, registradoPor: usuarioId,
  };
  if (corrigindo) {
    if (!input.motivo || input.motivo.trim().length < 3) {
      throw new MarketingError("MARKETING_MOTIVO_OBRIGATORIO", "Explique o motivo da correção (o histórico é mantido).", 400);
    }
    return corrigirAtribuicao(tx, empresaId, { ...nova, motivo: input.motivo, idEsperado: input.corrigeId! });
  }
  const criada = await registrarSeAusente(tx, empresaId, nova);
  if (!criada) throw new MarketingError("MARKETING_ORIGEM_JA_REGISTRADA", "Este registro já tem origem. Use “Corrigir” para trocar, com motivo.", 409);
  return { id: criada.id };
}

/** Atribuição desconhecida explícita (sem evidência): nunca usada para preencher lacuna com palpite. */
export function atribuicaoDesconhecida(alvoTipo: AlvoAtribuicao, alvoId: string, canal: CanalAtendimento | null, utm: Utm = {}): NovaAtribuicao {
  return { alvoTipo, alvoId, origemCodigo: ORIGEM_DESCONHECIDA, canalAtendimento: canal, metodo: "DESCONHECIDO", utm };
}
