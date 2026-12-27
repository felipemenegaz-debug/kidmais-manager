import { randomUUID } from "node:crypto";
import type { DbExecutor } from "../db/contracts.ts";
import { SQL_FECHAMENTO_AREA, type EntradaPeloLinkDoCliente } from "./acesso.ts";
import { AreaFamiliaError } from "./admin.ts";
import { primeiroNome } from "./formato.ts";
import { linkClienteInstalado } from "./link-cliente-instalado.ts";
import { linkClienteLigado, segredoLinkArea } from "./regras-http.ts";
import { caminhoArea, derivarTokenLink, hashesIguais, hashTokenArea } from "./tokens.ts";
import { travarCadastro, travarFestasDoCadastro, travarSessoes } from "./varias-festas.ts";

/**
 * Link do contratante por cliente e buffet (161, D-LC-1..10 de Felipe, 14/12/2026). Um link ativo por cadastro, sem data
 * de fim: ele só abre a área enquanto houver uma festa aberta do mesmo cadastro no mesmo buffet. O token é calculado do
 * id da linha e do segredo (derivarTokenLink); o banco guarda só o SHA-256, então a equipe pode ver o mesmo link de novo.
 * Gerar, ver, copiar e revogar gravam area_familia_link_eventos, sem token nem endereço.
 *
 * As funções do painel recebem a transação do tenant comprovado (withTenantTransaction) e a rota só responde depois do
 * COMMIT. Ordem das travas: empresa (prova de tenant) → cadastro → festas → cliente → contratantes → códigos → links.
 */
export { linkClienteInstalado };

export type CtxLinkCliente = { empresaId: string; usuarioId: string };

/**
 * Festas abertas do cadastro ($1 = cliente, $2 = empresa): a mesma regra da 156 (SQL_FESTAS_DO_CADASTRO + área aberta),
 * partindo do cliente em vez da pessoa, porque na primeira entrada a festa pode ainda não ter a linha do contratante.
 */
const SQL_FESTAS_ABERTAS_DO_CLIENTE = `
  SELECT f.id::text AS id, fe.data_evento::text AS data, coalesce(v.snapshot #>> '{aniversariante,nome}', '') AS nome,
         ${SQL_FECHAMENTO_AREA} AS fecha_em,
         fe.data_evento >= (clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date AS a_frente
    FROM fechamentos fe
    JOIN pacotes pac ON pac.id = fe.pacote_id AND pac.empresa_id = $2::uuid
    JOIN contratos c ON c.fechamento_id = fe.id AND c.status <> 'CANCELADO'
    JOIN festas f ON f.contrato_id = c.id AND f.invalidada_em IS NULL
    JOIN contrato_fluxos fl ON fl.contrato_id = c.id
    JOIN contrato_versoes v ON v.id = fl.versao_vigente_id AND v.contrato_id = c.id AND v.status = 'ASSINADA'
   WHERE fe.cliente_id = $1::uuid AND clock_timestamp() < ${SQL_FECHAMENTO_AREA}`;

export type FestaAberta = { id: string; data: string; aniversariante: string; fechaEm: string };
type LinhaFestaAberta = { id: string; data: string; nome: string; fecha_em: Date | string };
const festaAberta = (r: LinhaFestaAberta): FestaAberta =>
  ({ id: r.id, data: r.data.slice(0, 10), aniversariante: primeiroNome(r.nome), fechaEm: new Date(r.fecha_em).toISOString() });

/** D-LC-5: primeiro a festa mais próxima de hoje para a frente; sem nenhuma à frente, a aberta mais recente. */
export async function festasAbertasDoCliente(conexao: DbExecutor, empresaId: string, clienteId: string): Promise<FestaAberta[]> {
  const { rows } = await conexao.query<LinhaFestaAberta>(
    `SELECT id, data, nome, fecha_em FROM (${SQL_FESTAS_ABERTAS_DO_CLIENTE}) x
      ORDER BY a_frente DESC, CASE WHEN a_frente THEN data END ASC, data DESC, id`,
    [clienteId, empresaId],
  );
  return rows.map(festaAberta);
}

/**
 * Por que o cadastro não tem área aberta, nesta ordem (vale o primeiro que servir). "No prazo" = a janela da área daquele
 * fechamento ainda não terminou (vale também para contrato sem festa: a janela sai da data do evento).
 * 1. CONTRATO_NAO_ASSINADO: há contrato não cancelado, no prazo, sem versão vigente assinada, mesmo com festa antiga já
 *    encerrada (o que falta para a área abrir é a assinatura). Fora do prazo, assinar não abre nada: não conta aqui.
 * 2. SEM_FESTA_VALIDA: há contrato assinado, no prazo, sem festa válida (festa removida), mesmo com festa antiga já encerrada.
 * 3. AREA_ENCERRADA: há festa válida de contrato assinado, todas fora do prazo.
 * 4. PRAZO_ENCERRADO: há contrato não cancelado, todos fora do prazo, e nenhum tem assinatura e festa válida juntas
 *    (contrato antigo nunca assinado, ou assinado com a festa removida).
 * 5. CONTRATO_CANCELADO: só há contrato cancelado. SEM_CONTRATO: não há contrato nenhum.
 */
export type MotivoSemArea =
  | "CONTRATO_NAO_ASSINADO" | "SEM_FESTA_VALIDA" | "AREA_ENCERRADA" | "PRAZO_ENCERRADO" | "CONTRATO_CANCELADO" | "SEM_CONTRATO";
type SituacaoDaArea = { festasAbertas: FestaAberta[]; semArea: MotivoSemArea | null; areaEncerradaEm: string | null };

/**
 * Festas abertas e motivo numa consulta só: em READ COMMITTED, duas leituras veriam bancos diferentes se uma assinatura fosse
 * confirmada entre elas. `agora` é lido uma vez, então cada festa é aberta ou encerrada pelo mesmo instante. As regras de
 * festa aberta e a ordem (D-LC-5) são as de festasAbertasDoCliente. Sem travas. $1 = cliente, $2 = empresa.
 */
const SQL_SITUACAO_DA_AREA = `
  WITH agora AS MATERIALIZED (SELECT clock_timestamp() AS em),
  linhas AS (
    SELECT c.status = 'CANCELADO' AS cancelado, v.id IS NOT NULL AS assinado, f.id IS NOT NULL AS com_festa,
           f.id::text AS id, fe.data_evento::text AS data, coalesce(v.snapshot #>> '{aniversariante,nome}', '') AS nome,
           ${SQL_FECHAMENTO_AREA} AS fecha_em, agora.em < ${SQL_FECHAMENTO_AREA} AS na_janela,
           fe.data_evento >= (agora.em AT TIME ZONE 'America/Sao_Paulo')::date AS a_frente
      FROM agora
      CROSS JOIN fechamentos fe
      JOIN pacotes pac ON pac.id = fe.pacote_id AND pac.empresa_id = $2::uuid
      JOIN contratos c ON c.fechamento_id = fe.id
      LEFT JOIN festas f ON f.contrato_id = c.id AND f.invalidada_em IS NULL
      LEFT JOIN contrato_fluxos fl ON fl.contrato_id = c.id
      LEFT JOIN contrato_versoes v ON v.id = fl.versao_vigente_id AND v.contrato_id = c.id AND v.status = 'ASSINADA'
     WHERE fe.cliente_id = $1::uuid
  )
  SELECT coalesce(json_agg(json_build_object('id', id, 'data', data, 'nome', nome, 'fecha_em', fecha_em)
                    ORDER BY a_frente DESC, CASE WHEN a_frente THEN data END ASC, data DESC, id)
                    FILTER (WHERE NOT cancelado AND assinado AND com_festa AND na_janela), '[]'::json) AS abertas,
         max(fecha_em) FILTER (WHERE NOT cancelado AND assinado AND com_festa AND NOT na_janela) AS encerrada_em,
         count(*) FILTER (WHERE NOT cancelado AND na_janela AND NOT assinado)::int AS sem_assinatura,
         count(*) FILTER (WHERE NOT cancelado AND na_janela AND assinado AND NOT com_festa)::int AS sem_festa,
         count(*) FILTER (WHERE NOT cancelado)::int AS vigentes,
         count(*)::int AS contratos
    FROM linhas`;

async function situacaoDaArea(conexao: DbExecutor, empresaId: string, clienteId: string): Promise<SituacaoDaArea> {
  const r = (await conexao.query<{
    abertas: LinhaFestaAberta[]; encerrada_em: Date | null; sem_assinatura: number; sem_festa: number; vigentes: number; contratos: number;
  }>(SQL_SITUACAO_DA_AREA, [clienteId, empresaId])).rows[0];
  const sem = (semArea: MotivoSemArea, areaEncerradaEm: string | null = null): SituacaoDaArea => ({ festasAbertas: [], semArea, areaEncerradaEm });
  if (r.abertas.length > 0) return { festasAbertas: r.abertas.map(festaAberta), semArea: null, areaEncerradaEm: null };
  if (r.sem_assinatura > 0) return sem("CONTRATO_NAO_ASSINADO");
  if (r.sem_festa > 0) return sem("SEM_FESTA_VALIDA");
  if (r.encerrada_em) return sem("AREA_ENCERRADA", new Date(r.encerrada_em).toISOString());
  if (r.vigentes > 0) return sem("PRAZO_ENCERRADO");
  return sem(r.contratos > 0 ? "CONTRATO_CANCELADO" : "SEM_CONTRATO");
}

// ---------------------------------------------------------------------------------------------------------------------
// Entrada da família (chamada por iniciarEntrada e confirmarEntrada, em acesso.ts)
// ---------------------------------------------------------------------------------------------------------------------

const ENTRADA: EntradaPeloLinkDoCliente = {
  async localizar(tx, empresaId, tokenHash) {
    if (!(await linkClienteInstalado(tx))) return null;
    const link = (await tx.query<{ id: string; cliente_id: string; autor: string; tipo_pessoa: string | null; cpf: string | null; cnpj: string | null }>(
      `SELECT k.id::text AS id, k.cliente_id::text AS cliente_id, k.criado_por_usuario_id::text AS autor, cl.tipo_pessoa, cl.cpf, cl.cnpj
         FROM cliente_links_area k JOIN clientes cl ON cl.id = k.cliente_id AND cl.empresa_id = k.empresa_id
        WHERE k.token_hash = $1 AND k.empresa_id = $2::uuid AND k.revogado_em IS NULL`,
      [tokenHash, empresaId],
    )).rows[0];
    if (!link) return null;
    const festa = (await festasAbertasDoCliente(tx, empresaId, link.cliente_id))[0];
    if (!festa) return null;
    return { linkId: link.id, clienteId: link.cliente_id, autorId: link.autor, festaId: festa.id, tipo: link.tipo_pessoa, cpf: link.cpf, cnpj: link.cnpj };
  },

  async contratante(tx, empresaId, link) {
    const ler = async () => (await tx.query<{ id: string }>(
      `SELECT id::text AS id FROM festa_pessoas
        WHERE festa_id = $1::uuid AND empresa_id = $2::uuid AND cliente_id = $3::uuid AND papel = 'CONTRATANTE' AND removido_em IS NULL`,
      [link.festaId, empresaId, link.clienteId],
    )).rows[0]?.id ?? null;
    const atual = await ler();
    if (atual) return atual;
    // Só na primeira entrada em cada festa. O INSERT pede KEY SHARE no autor do link, na empresa e na festa pelas chaves
    // estrangeiras: eles são presos antes, na ordem do painel (provarTenant: usuário → empresa → o resto). A festa é relida e presa: invalidada durante a espera, recusa (o
    // gatilho da 123 daria erro no INSERT).
    await tx.query("SELECT 1 FROM usuarios_administrativos WHERE id = $1::uuid FOR KEY SHARE", [link.autorId]);
    await tx.query("SELECT 1 FROM empresas WHERE id = $1::uuid FOR KEY SHARE", [empresaId]);
    const festa = await tx.query(
      `SELECT 1 FROM festas f JOIN contratos c ON c.id = f.contrato_id JOIN fechamentos fe ON fe.id = c.fechamento_id
        WHERE f.id = $1::uuid AND f.invalidada_em IS NULL AND c.status <> 'CANCELADO' AND fe.cliente_id = $2::uuid
        FOR SHARE OF f`,
      [link.festaId, link.clienteId]);
    if (festa.rowCount !== 1) return null;
    await tx.query(
      `INSERT INTO festa_pessoas (festa_id, empresa_id, papel, cliente_id, criado_por_usuario_id)
       VALUES ($1::uuid, $2::uuid, 'CONTRATANTE', $3::uuid, $4::uuid)
       ON CONFLICT (festa_id, papel) WHERE removido_em IS NULL DO NOTHING`,
      [link.festaId, empresaId, link.clienteId, link.autorId],
    );
    return ler();
  },

  async aindaAtivo(tx, link) {
    const r = await tx.query("SELECT 1 FROM cliente_links_area WHERE id = $1::uuid AND revogado_em IS NULL FOR SHARE", [link.linkId]);
    return r.rowCount === 1;
  },
};

/** Entrada pelo link do cliente conforme o ambiente: sem a chave ou sem o segredo (D-LC-7), tudo como antes. */
export function entradaPeloLinkDoCliente(env: Record<string, string | undefined> = process.env): EntradaPeloLinkDoCliente | undefined {
  return linkClienteLigado(env) && segredoLinkArea(env) ? ENTRADA : undefined;
}

// ---------------------------------------------------------------------------------------------------------------------
// Painel do buffet
// ---------------------------------------------------------------------------------------------------------------------

/**
 * DISPONIVEL: o link pode ser mostrado de novo. SEM_LINK: ainda não foi gerado. LINK_ANTIGO: existe, mas não confere com
 * o segredo atual (não dá para mostrar; só gerar outro). CADASTRO_MESCLADO: juntado a outro cadastro, não recebe link.
 * SEM_SEGREDO: falta o segredo no ambiente. INDISPONIVEL: chave desligada ou 161 ausente.
 */
export type RecuperacaoLink = "DISPONIVEL" | "SEM_LINK" | "LINK_ANTIGO" | "CADASTRO_MESCLADO" | "SEM_SEGREDO" | "INDISPONIVEL";

export type EstadoLinkCliente = {
  clienteId: string;
  recuperacao: RecuperacaoLink;
  link: { id: string; geradoEm: string; geradoPor: string | null } | null;
  /** O link abre agora? (há festa aberta do cadastro; a primeira da lista é a da entrada) */
  funcionaAgora: boolean;
  festasAbertas: FestaAberta[];
  /** Motivo de não haver festa aberta; null quando há. Preenchido em toda `recuperacao`. */
  semArea: MotivoSemArea | null;
  /** AREA_ENCERRADA: quando fechou a área da última festa. */
  areaEncerradaEm: string | null;
  /** Links por festa do contratante, de antes, que ainda valem (D-LC-4). */
  linksDeFestaAtivos: number;
};

/** Link do segundo responsável: a chave, o segredo ou a 161 faltam. */
export const MENSAGEM_MOSTRAR_INDISPONIVEL = "Mostrar o link de novo ainda não está disponível. Gere um link novo.";

type ClienteDoLink = { id: string; codigoEmpresa: string | null; mesclado: boolean };
type LinkAtivo = { id: string; tokenHash: string; geradoEm: string; geradoPor: string | null };

const CLIENTE_NAO_ENCONTRADO = () => new AreaFamiliaError("CLIENTE_NAO_ENCONTRADO", "Cliente não encontrado.", 404);
const INDISPONIVEL = () => new AreaFamiliaError("LINK_CLIENTE_INDISPONIVEL", "O link do cliente ainda não está disponível.", 503);
const SEM_FESTA_ABERTA = () => new AreaFamiliaError("AREA_INDISPONIVEL", "Este cliente não tem festa com a área aberta agora.", 409);
const MOSTRAR_INDISPONIVEL = () => new AreaFamiliaError("LINK_CLIENTE_INDISPONIVEL", MENSAGEM_MOSTRAR_INDISPONIVEL, 503);
const FESTA_NAO_ENCONTRADA = () => new AreaFamiliaError("FESTA_NAO_ENCONTRADA", "Festa não encontrada.", 404);
const NAO_RECUPERAVEL = (onde = "") =>
  new AreaFamiliaError("LINK_NAO_RECUPERAVEL", `Este link não pode ser mostrado de novo. Gere um link novo${onde}.`, 409);
const SEM_LINK = () => new AreaFamiliaError("LINK_AUSENTE", "Este cliente ainda não tem link. Gere o link do cliente.", 409);
const SEM_ENDERECO = () => new AreaFamiliaError("EMPRESA_SEM_ENDERECO", "Defina o endereço público do buffet antes de enviar o link.", 409);

/**
 * travar: prende o cadastro com espera curta. A mescla segura o cadastro e ainda pede a empresa, que o painel já prendeu: esta
 * operação desiste antes do detector de deadlock e a rota a repete (repetirSeTravaOcupada).
 */
async function clienteDaEmpresa(tx: DbExecutor, ctx: CtxLinkCliente, clienteId: string, travar = false): Promise<ClienteDoLink> {
  type Linha = { id: string; codigo: string | null; mesclado: boolean };
  const sql = `SELECT cl.id::text AS id, e.codigo, cl.status = 'MESCLADO' AS mesclado
       FROM clientes cl JOIN empresas e ON e.id = cl.empresa_id
      WHERE cl.id = $1::uuid AND cl.empresa_id = $2::uuid`;
  const params = [clienteId, ctx.empresaId];
  const r = (travar ? await travarSessoes<Linha>(tx, `${sql} FOR SHARE OF cl`, params) : await tx.query<Linha>(sql, params)).rows[0];
  if (!r) throw CLIENTE_NAO_ENCONTRADO();
  return { id: r.id, codigoEmpresa: r.codigo, mesclado: r.mesclado };
}

async function linkAtivo(tx: DbExecutor, ctx: CtxLinkCliente, clienteId: string): Promise<LinkAtivo | null> {
  const r = (await tx.query<{ id: string; token_hash: string; criado_em: Date; autor: string | null }>(
    `SELECT k.id::text AS id, k.token_hash, k.criado_em, u.nome AS autor
       FROM cliente_links_area k LEFT JOIN usuarios_administrativos u ON u.id = k.criado_por_usuario_id
      WHERE k.cliente_id = $1::uuid AND k.empresa_id = $2::uuid AND k.revogado_em IS NULL`,
    [clienteId, ctx.empresaId],
  )).rows[0];
  return r ? { id: r.id, tokenHash: r.token_hash, geradoEm: new Date(r.criado_em).toISOString(), geradoPor: r.autor } : null;
}

/** O token do link, só se ele confere com o hash gravado (link aleatório ou de outro segredo: null, nada é mostrado). */
export function recuperarTokenLink(segredo: Buffer, tipo: "cliente" | "festa", linkId: string, tokenHash: string): string | null {
  const token = derivarTokenLink(segredo, tipo, linkId);
  return hashesIguais(hashTokenArea(token), tokenHash) ? token : null;
}

async function registrarEvento(
  tx: DbExecutor, ctx: CtxLinkCliente, alvo: { cliente: string } | { festa: string },
  tipo: "LINK_GERADO" | "LINK_VISTO" | "LINK_REVOGADO", motivo: string,
) {
  await tx.query(
    `INSERT INTO area_familia_link_eventos (empresa_id, cliente_link_id, festa_link_id, autor_usuario_id, tipo, motivo)
     VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6)`,
    [ctx.empresaId, "cliente" in alvo ? alvo.cliente : null, "festa" in alvo ? alvo.festa : null, ctx.usuarioId, tipo, motivo],
  );
}

/** Estado do cartão, sem token. Cliente de outro buffet ou inexistente: o mesmo 404. */
export async function estadoLinkCliente(
  tx: DbExecutor, ctx: CtxLinkCliente, clienteId: string, config: { ligado: boolean; segredo: Buffer | null },
): Promise<EstadoLinkCliente> {
  const cliente = await clienteDaEmpresa(tx, ctx, clienteId);
  const situacao = await situacaoDaArea(tx, ctx.empresaId, cliente.id);
  const linksDeFestaAtivos = (await tx.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM festa_links_area l JOIN festa_pessoas p ON p.id = l.pessoa_id
      WHERE p.cliente_id = $1::uuid AND p.empresa_id = $2::uuid AND p.papel = 'CONTRATANTE' AND p.removido_em IS NULL
        AND l.revogado_em IS NULL AND l.expira_em > clock_timestamp()`,
    [cliente.id, ctx.empresaId],
  )).rows[0].n;
  const base = { clienteId: cliente.id, ...situacao, linksDeFestaAtivos };
  if (!config.ligado || !(await linkClienteInstalado(tx))) return { ...base, recuperacao: "INDISPONIVEL", link: null, funcionaAgora: false };
  const ativo = await linkAtivo(tx, ctx, cliente.id);
  const link = ativo && { id: ativo.id, geradoEm: ativo.geradoEm, geradoPor: ativo.geradoPor };
  if (cliente.mesclado) return { ...base, recuperacao: "CADASTRO_MESCLADO", link, funcionaAgora: false };
  // Sem o segredo a entrada pelo link do cliente também está fechada (D-LC-7).
  if (!config.segredo) return { ...base, recuperacao: "SEM_SEGREDO", link, funcionaAgora: false };
  const recuperacao: RecuperacaoLink = !ativo ? "SEM_LINK"
    : recuperarTokenLink(config.segredo, "cliente", ativo.id, ativo.tokenHash) ? "DISPONIVEL" : "LINK_ANTIGO";
  return { ...base, recuperacao, link, funcionaAgora: ativo !== null && situacao.festasAbertas.length > 0 };
}

export type AcaoLinkCliente = "GERAR" | "MOSTRAR" | "COPIAR_LINK" | "COPIAR_MENSAGEM" | "GERAR_NOVO";
/** `caminho` só é nulo em GERAR_NOVO sem festa aberta: o link anterior caiu, e o novo aparece quando houver festa. */
export type LinkClienteEntregue = { linkId: string; caminho: string | null; geradoAgora: boolean };

async function inserirLink(tx: DbExecutor, ctx: CtxLinkCliente, clienteId: string, segredo: Buffer, motivo: string) {
  const id = randomUUID();
  const token = derivarTokenLink(segredo, "cliente", id);
  await tx.query(
    "INSERT INTO cliente_links_area (id, cliente_id, empresa_id, token_hash, criado_por_usuario_id) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::uuid)",
    [id, clienteId, ctx.empresaId, hashTokenArea(token), ctx.usuarioId],
  );
  await registrarEvento(tx, ctx, { cliente: id }, "LINK_GERADO", motivo);
  return { id, token };
}

/** "Gerar link novo": caem o link do cliente, os links de festa do contratante no buffet e os códigos pendentes dele. */
async function revogarTudoDoContratante(tx: DbExecutor, ctx: CtxLinkCliente, clienteId: string) {
  // Espera curta nas duas travas: quem pede ou confirma o código segura a pessoa ou a linha do código e ainda pode pedir a
  // empresa, que está presa aqui. Esta operação desiste antes do detector de deadlock e a rota a repete (repetirSeTravaOcupada).
  const pessoas = (await travarSessoes<{ id: string }>(tx,
    `SELECT id::text AS id FROM festa_pessoas
      WHERE cliente_id = $1::uuid AND empresa_id = $2::uuid AND papel = 'CONTRATANTE' ORDER BY id FOR UPDATE`,
    [clienteId, ctx.empresaId])).rows.map((p) => p.id);
  if (pessoas.length > 0) {
    await travarSessoes(tx,
      `SELECT 1 FROM validacoes_identidade_cliente
        WHERE festa_pessoa_id = ANY($1::uuid[]) AND finalidade = 'AREA_FAMILIA' AND status = 'PENDENTE' ORDER BY id FOR UPDATE`,
      [pessoas]);
    await tx.query("SELECT kidmais_123_cancelar_codigos(x) FROM unnest($1::uuid[]) AS x", [pessoas]);
    const antigos = (await tx.query<{ id: string }>(
      `UPDATE festa_links_area SET revogado_em = clock_timestamp(), motivo_revogacao = 'NOVO_LINK'
        WHERE pessoa_id = ANY($1::uuid[]) AND revogado_em IS NULL RETURNING id::text AS id`,
      [pessoas],
    )).rows;
    for (const l of antigos) await registrarEvento(tx, ctx, { festa: l.id }, "LINK_REVOGADO", "NOVO_LINK");
  }
  const revogado = (await tx.query<{ id: string | null }>(
    "SELECT kidmais161_revogar_link_cliente($1::uuid, $2::uuid, 'NOVO_LINK')::text AS id", [clienteId, ctx.empresaId])).rows[0].id;
  if (revogado) await registrarEvento(tx, ctx, { cliente: revogado }, "LINK_REVOGADO", "NOVO_LINK");
}

/**
 * Ações do cartão. GERAR cria o link na primeira vez e, se ele já existe, mostra o mesmo (nunca troca). GERAR_NOVO revoga e
 * substitui; não derruba aparelhos conectados (D-LC-6). Mostrar exige o mesmo que a entrada: link ativo e festa aberta.
 */
export async function executarAcaoLinkCliente(
  tx: DbExecutor, ctx: CtxLinkCliente, clienteId: string, acao: AcaoLinkCliente, segredo: Buffer,
): Promise<LinkClienteEntregue> {
  if (!(await linkClienteInstalado(tx))) throw INDISPONIVEL();
  const { id } = await clienteDaEmpresa(tx, ctx, clienteId);
  await travarCadastro(tx, ctx.empresaId, id);
  await travarFestasDoCadastro(tx, ctx.empresaId, id);
  const cliente = await clienteDaEmpresa(tx, ctx, id, true);
  const codigo = cliente.codigoEmpresa;
  if (!codigo) throw SEM_ENDERECO();
  if (cliente.mesclado) throw new AreaFamiliaError("CADASTRO_MESCLADO", "Este cadastro foi juntado a outro e não tem link do cliente. Gere o link no painel da festa.", 409);
  const aberta = (await festasAbertasDoCliente(tx, ctx.empresaId, id)).length > 0;
  const endereco = (token: string) => `${caminhoArea(codigo)}#${token}`;
  const ativo = await linkAtivo(tx, ctx, id);

  if (acao === "GERAR_NOVO") {
    if (!ativo && !aberta) throw SEM_FESTA_ABERTA();
    await revogarTudoDoContratante(tx, ctx, id);
    const novo = await inserirLink(tx, ctx, id, segredo, "NOVO_LINK");
    return { linkId: novo.id, caminho: aberta ? endereco(novo.token) : null, geradoAgora: true };
  }
  if (!aberta) throw SEM_FESTA_ABERTA();
  if (!ativo) {
    if (acao !== "GERAR") throw SEM_LINK();
    const novo = await inserirLink(tx, ctx, id, segredo, "PRIMEIRO_LINK");
    return { linkId: novo.id, caminho: endereco(novo.token), geradoAgora: true };
  }
  const token = recuperarTokenLink(segredo, "cliente", ativo.id, ativo.tokenHash);
  if (!token) throw NAO_RECUPERAVEL();
  await registrarEvento(tx, ctx, { cliente: ativo.id }, "LINK_VISTO", acao === "GERAR" ? "MOSTRAR" : acao);
  return { linkId: ativo.id, caminho: endereco(token), geradoAgora: false };
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

async function festaDoBuffet(tx: DbExecutor, ctx: CtxLinkCliente, festaId: string) {
  if (!UUID.test(festaId)) throw FESTA_NAO_ENCONTRADA();
  const r = (await tx.query<{ cliente_id: string; mesclado: boolean; codigo: string | null; aberta: boolean; fecha_em: Date }>(
    `SELECT fe.cliente_id::text AS cliente_id, cl.status = 'MESCLADO' AS mesclado, e.codigo, ${SQL_FECHAMENTO_AREA} AS fecha_em,
            (f.invalidada_em IS NULL AND c.status <> 'CANCELADO' AND clock_timestamp() < ${SQL_FECHAMENTO_AREA}) AS aberta
       FROM festas f JOIN contratos c ON c.id = f.contrato_id JOIN fechamentos fe ON fe.id = c.fechamento_id
       JOIN clientes cl ON cl.id = fe.cliente_id
       JOIN empresas e ON e.id = $2::uuid
      WHERE f.id = $1::uuid AND kidmais_123_empresa_da_festa(f.id) = $2::uuid`,
    [festaId, ctx.empresaId],
  )).rows[0];
  if (!r) throw FESTA_NAO_ENCONTRADA();
  return r;
}

/**
 * "Gerar link" do contratante no painel da festa, com a chave ligada (D-LC-4): gera ou mostra o link do cliente. `expiraEm` é
 * o fechamento da área desta festa (o link em si não tem data). Null: a rota segue pelo link da festa, como antes. É o caso sem
 * a 161, com a área desta festa fechada (a recusa é a de sempre) e com o cadastro mesclado: a festa continua no cadastro
 * secundário, que o link do principal não abre.
 */
export async function gerarLinkPelaFesta(
  tx: DbExecutor, ctx: CtxLinkCliente, festaId: string, segredo: Buffer,
): Promise<{ caminho: string; expiraEm: string } | null> {
  if (!(await linkClienteInstalado(tx))) return null;
  const f = await festaDoBuffet(tx, ctx, festaId);
  if (!f.aberta || f.mesclado) return null;
  const { caminho } = await executarAcaoLinkCliente(tx, ctx, f.cliente_id, "GERAR", segredo).catch((e) => {
    // O painel da festa não troca o link do cliente (ele vale para todas as festas): a troca é na ficha.
    throw e instanceof AreaFamiliaError && e.code === "LINK_NAO_RECUPERAVEL" ? NAO_RECUPERAVEL(" na ficha do cliente") : e;
  });
  if (!caminho) throw SEM_FESTA_ABERTA();
  return { caminho, expiraEm: new Date(f.fecha_em).toISOString() };
}

/** Mostra de novo o link ativo do segundo responsável, só na festa dele (D-LC-3). Link de antes: LINK_NAO_RECUPERAVEL. */
export async function mostrarLinkDoSegundo(
  tx: DbExecutor, ctx: CtxLinkCliente, festaId: string, motivo: "MOSTRAR" | "COPIAR_LINK" | "COPIAR_MENSAGEM", segredo: Buffer,
): Promise<{ linkId: string; caminho: string; expiraEm: string }> {
  if (!(await linkClienteInstalado(tx))) throw MOSTRAR_INDISPONIVEL();
  const f = await festaDoBuffet(tx, ctx, festaId);
  if (!f.aberta) throw new AreaFamiliaError("AREA_INDISPONIVEL", "A área desta festa não está disponível.", 409);
  if (!f.codigo) throw SEM_ENDERECO();
  const l = (await tx.query<{ id: string; token_hash: string; expira_em: Date }>(
    `SELECT l.id::text AS id, l.token_hash, l.expira_em
       FROM festa_links_area l JOIN festa_pessoas p ON p.id = l.pessoa_id
      WHERE p.festa_id = $1::uuid AND p.empresa_id = $2::uuid AND p.papel = 'SEGUNDO_RESPONSAVEL' AND p.removido_em IS NULL
        AND l.revogado_em IS NULL AND l.expira_em > clock_timestamp()
      FOR SHARE OF p, l`,
    [festaId, ctx.empresaId],
  )).rows[0];
  if (!l) throw new AreaFamiliaError("LINK_AUSENTE", "O segundo responsável não tem link ativo. Gere um link novo.", 409);
  const token = recuperarTokenLink(segredo, "festa", l.id, l.token_hash);
  if (!token) throw NAO_RECUPERAVEL();
  await registrarEvento(tx, ctx, { festa: l.id }, "LINK_VISTO", motivo);
  return { linkId: l.id, caminho: `${caminhoArea(f.codigo)}#${token}`, expiraEm: new Date(l.expira_em).toISOString() };
}
