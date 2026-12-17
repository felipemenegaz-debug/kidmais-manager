import { randomBytes, randomInt } from "node:crypto";
import type { DbExecutor } from "../db/contracts.ts";
import { hashProvaIdentidadeToken, mascararTelefoneIdentidade } from "../identidade/services/identity.service.ts";
import { registrarEnvioOtp, registrarTentativaInvalida } from "../identidade/repositories/identidade.repository.ts";
import type { IdentityOtpSender } from "../identidade/services/models.ts";
import {
  CODIGO_EMPRESA_AREA, documentoCanonico, FORMATO_TOKEN_AREA, gerarTokenArea, hashCodigoArea, hashDocumentoPessoa, hashesIguais,
  hashTokenArea, type OrigemCodigo,
} from "./tokens.ts";
import { linkClienteInstalado } from "./link-cliente-instalado.ts";

/**
 * Entrada na área "Minha festa" (123). Toda recusa da prova é a MESMA (`{ ok: false }`): link inválido, vencido ou
 * revogado, documento errado, pessoa removida, festa de outra empresa, contrato cancelado, festa invalidada ou área
 * fechada. Nada de CPF, token, código ou telefone em log.
 *
 * As funções recebem a conexão/transação: a rota abre a transação (withTransaction) e as suítes usam a do teste.
 */
export const CODIGO_TTL_MS = 10 * 60 * 1000;
/**
 * Código emitido pela versão anterior, durante a troca de versão: até quanto tempo depois da revogação de um link ele ainda pode ter
 * saído desse link. Cobre só o resto da transação que revoga (gravar o link novo e o evento, COMMIT). Pelo link novo ninguém pede um
 * código tão cedo: ele só aparece no painel depois do COMMIT e ainda precisa ser enviado, aberto e ter o documento digitado.
 */
export const FOLGA_TROCA_LINK_MS = 5_000;
export const MAX_TENTATIVAS_CODIGO = 5;
/** Códigos por pessoa: no máximo 3 por hora e 8 por dia. */
export const CODIGOS_POR_HORA = 3;
export const CODIGOS_POR_DIA = 8;
/** Erros por pessoa em 24 h, somados entre códigos (pedir um código novo não zera). */
export const ERROS_POR_DIA = 10;

/** A área fecha no fim do dia data_evento + 30 (America/Sao_Paulo): início do dia data_evento + 31. */
export const SQL_FECHAMENTO_AREA = `(((fe.data_evento + 31)::timestamp) AT TIME ZONE 'America/Sao_Paulo')`;

/**
 * Predicado de acesso da pessoa `p` (com f, c, fe): pessoa ativa, festa válida, contrato não cancelado, contratante ainda
 * é o cliente da festa e a área ainda aberta.
 */
export const SQL_ACESSO_ABERTO = `p.removido_em IS NULL AND f.invalidada_em IS NULL AND c.status <> 'CANCELADO'
  AND (p.papel <> 'CONTRATANTE' OR p.cliente_id = fe.cliente_id)
  AND clock_timestamp() < ${SQL_FECHAMENTO_AREA}`;

export const SQL_JUNCAO_FESTA = `JOIN festas f ON f.id = p.festa_id
  JOIN contratos c ON c.id = f.contrato_id
  JOIN fechamentos fe ON fe.id = c.fechamento_id
  JOIN clientes cl ON cl.id = fe.cliente_id`;

export type RecusaArea = { ok: false; motivo: "RECUSADO" | "LIMITE" | "CODIGO_INCORRETO" };
const RECUSADO: RecusaArea = { ok: false, motivo: "RECUSADO" };

/** Link do cliente (161) achado pelo token: a festa em que a pessoa entra e o documento do cadastro. */
export type LinkDoClienteNaEntrada = {
  linkId: string; clienteId: string; autorId: string; festaId: string;
  tipo: string | null; cpf: string | null; cnpj: string | null;
};

/** Entrada pelo link do cliente (lib/area-familia/link-cliente.ts). Ausente com a chave desligada ou sem o segredo. */
export type EntradaPeloLinkDoCliente = {
  /** Link ativo da empresa com festa aberta, sem travas. Qualquer outra situação: null. */
  localizar(tx: DbExecutor, empresaId: string, tokenHash: string): Promise<LinkDoClienteNaEntrada | null>;
  /** Pessoa CONTRATANTE da festa escolhida; cria a linha que faltar. */
  contratante(tx: DbExecutor, empresaId: string, link: LinkDoClienteNaEntrada): Promise<string | null>;
  /** Prende o link até o fim da transação e confere que ninguém o revogou no meio. */
  aindaAtivo(tx: DbExecutor, link: LinkDoClienteNaEntrada): Promise<boolean>;
};

type LinkDaPessoa = { tipo: OrigemCodigo["tipo"]; id: string; ativo: boolean; caiu_depois: boolean };

/**
 * Todos os links que já abriram a área para a pessoa, ativos ou não: os de festa dela e, com a 161 no banco, os do cliente (do
 * contratante). Com a chave do link do cliente desligada, eles contam como inativos. caiu_depois: link de festa revogado depois
 * de o código ser pedido (ver revogarLinksDaPessoa). Código pedido na versão anterior, durante a troca de versão, se reconhece por
 * criado_em igual a ultimo_envio_em (os dois eram o now() da transação): ele podia sair de um link com a revogação ainda sem COMMIT,
 * então a queda até FOLGA_TROCA_LINK_MS antes dele também conta.
 */
async function linksDaPessoa(tx: DbExecutor, pessoaId: string, validacaoId: string, clienteLigado: boolean): Promise<LinkDaPessoa[]> {
  const festa = `SELECT 'festa' AS tipo, l.id::text AS id, l.revogado_em IS NULL AND l.expira_em > clock_timestamp() AS ativo,
                        coalesce(l.revogado_em >= v.criado_em - CASE WHEN v.criado_em = v.ultimo_envio_em THEN $3::int ELSE 0 END * interval '1 millisecond', false) AS caiu_depois
                   FROM validacoes_identidade_cliente v JOIN festa_links_area l ON l.pessoa_id = v.festa_pessoa_id
                  WHERE v.id = $2::uuid AND v.festa_pessoa_id = $1::uuid`;
  if (!(await linkClienteInstalado(tx))) return (await tx.query<LinkDaPessoa>(festa, [pessoaId, validacaoId, FOLGA_TROCA_LINK_MS])).rows;
  return (await tx.query<LinkDaPessoa>(
    `${festa}
     UNION ALL
     SELECT 'cliente', k.id::text, k.revogado_em IS NULL AND $4::boolean, false
       FROM validacoes_identidade_cliente v
       JOIN festa_pessoas p ON p.id = v.festa_pessoa_id AND p.papel = 'CONTRATANTE'
       JOIN cliente_links_area k ON k.cliente_id = p.cliente_id AND k.empresa_id = p.empresa_id
      WHERE v.id = $2::uuid AND p.id = $1::uuid`,
    [pessoaId, validacaoId, FOLGA_TROCA_LINK_MS, clienteLigado])).rows;
}

/**
 * Derruba o link de festa ativo da pessoa para outro entrar no lugar. O link é preso antes: quem pede o código o segura até o
 * COMMIT, então a hora da revogação é sempre posterior à de todo código que ele pediu, e a confirmação sabe que ele caiu.
 */
export async function revogarLinksDaPessoa(tx: DbExecutor, festaId: string, pessoaId: string) {
  await tx.query("SELECT 1 FROM festa_links_area WHERE pessoa_id = $1::uuid AND revogado_em IS NULL FOR UPDATE", [pessoaId]);
  await tx.query("SELECT kidmais_123_revogar_links($1::uuid, $2::uuid, 'NOVO_LINK')", [festaId, pessoaId]);
}

export type DependenciasArea = {
  pepper: string;
  enviarOtp: IdentityOtpSender;
  gerarCodigo?: () => string;
  linkCliente?: EntradaPeloLinkDoCliente;
};

export async function empresaDaArea(conexao: DbExecutor, codigo: string): Promise<string | null> {
  if (!CODIGO_EMPRESA_AREA.test(codigo)) return null;
  const { rows } = await conexao.query<{ id: string }>(
    "SELECT id::text AS id FROM empresas WHERE codigo = $1 AND status = 'ATIVA'", [codigo]);
  return rows.length === 1 ? rows[0].id : null;
}

/** Documento só com letras e dígitos, em maiúsculas (CNPJ alfanumérico). */
export function normalizarDocumento(valor: string | null | undefined) {
  return documentoCanonico(valor);
}

function documentoConfere(informado: string, cadastro: { tipo: string | null; cpf: string | null; cnpj: string | null }, pepper: string) {
  const esperado = normalizarDocumento(cadastro.tipo === "PJ" ? cadastro.cnpj : cadastro.cpf);
  if (!esperado || !informado) return false;
  // Comparação em tempo constante, pelos HMAC (mesmo tamanho) da forma canônica, que mantém as letras do CNPJ (AF-R2).
  return hashesIguais(hashDocumentoPessoa(informado, pepper), hashDocumentoPessoa(esperado, pepper));
}

const COLUNAS_LINK = `p.id::text AS pessoa_id, p.papel, fe.cliente_id::text AS cliente_id, cl.tipo_pessoa, cl.cpf, cl.cnpj,
            cl.whatsapp AS whatsapp_cliente, p.whatsapp AS whatsapp_pessoa, p.documento_hash`;

type LinhaLink = {
  pessoa_id: string;
  papel: "CONTRATANTE" | "SEGUNDO_RESPONSAVEL";
  cliente_id: string;
  tipo_pessoa: string | null;
  cpf: string | null;
  cnpj: string | null;
  whatsapp_cliente: string | null;
  whatsapp_pessoa: string | null;
  documento_hash: string | null;
};

/**
 * Entrada pelo link do cliente (161): o documento confere antes de criar qualquer linha; depois a pessoa e o cadastro são
 * presos como no link da festa e o link é relido com trava ("Gerar link novo" e a mescla esperam, ou já o revogaram).
 */
async function linhaPeloLinkDoCliente(
  tx: DbExecutor, deps: DependenciasArea & { linkCliente: EntradaPeloLinkDoCliente }, empresaId: string, tokenHash: string, documento: string,
): Promise<{ linha: LinhaLink; linkClienteId: string } | null> {
  const link = await deps.linkCliente.localizar(tx, empresaId, tokenHash);
  if (!link || !documentoConfere(documento, link, deps.pepper)) return null;
  const pessoaId = await deps.linkCliente.contratante(tx, empresaId, link);
  if (!pessoaId) return null;
  const linha = (await tx.query<LinhaLink>(
    `SELECT ${COLUNAS_LINK}
       FROM festa_pessoas p
       ${SQL_JUNCAO_FESTA}
      WHERE p.id = $1::uuid AND p.empresa_id = $2::uuid AND p.papel = 'CONTRATANTE' AND p.cliente_id = $3::uuid
        AND ${SQL_ACESSO_ABERTO}
      FOR UPDATE OF p FOR SHARE OF cl`,
    [pessoaId, empresaId, link.clienteId],
  )).rows[0];
  return linha && (await deps.linkCliente.aindaAtivo(tx, link)) ? { linha, linkClienteId: link.linkId } : null;
}

export type InicioArea = { ok: true; validacaoId: string; destinoMascarado: string; expiraEm: string };

/**
 * Passo 1: link + documento. Confere tudo, aplica os limites da pessoa, encerra códigos pendentes dela e manda um código
 * novo só para o WhatsApp da própria pessoa (contratante: o do cadastro atual; segundo: o dele).
 */
export async function iniciarEntrada(
  tx: DbExecutor,
  deps: DependenciasArea,
  input: { empresaCodigo: string; token: string; documento?: string | null },
): Promise<InicioArea | RecusaArea> {
  if (!FORMATO_TOKEN_AREA.test(input.token)) return RECUSADO;
  const empresaId = await empresaDaArea(tx, input.empresaCodigo);
  if (!empresaId) return RECUSADO;
  const tokenHash = hashTokenArea(input.token);
  const documento = normalizarDocumento(input.documento);
  let origem: OrigemCodigo | null = null;
  let linha: LinhaLink | undefined;
  // A festa vem antes da pessoa, na ordem do painel e das ações da família, que a prendem (FOR UPDATE) para trocar o link: a troca, da
  // versão que for, espera este código ser gravado ou já terminou quando o link é lido. A hora da revogação fica sempre depois da do código.
  await tx.query(
    `SELECT 1 FROM festas WHERE id = (SELECT festa_id FROM festa_links_area WHERE token_hash = $1 AND empresa_id = $2::uuid)
        FOR KEY SHARE`, [tokenHash, empresaId]);
  const daFesta = (await tx.query<LinhaLink & { link_id: string }>(
    `SELECT ${COLUNAS_LINK}, l.id::text AS link_id
       FROM festa_links_area l
       JOIN festa_pessoas p ON p.id = l.pessoa_id
       ${SQL_JUNCAO_FESTA}
      WHERE l.token_hash = $1 AND l.empresa_id = $2::uuid AND l.revogado_em IS NULL AND l.expira_em > clock_timestamp()
        AND ${SQL_ACESSO_ABERTO}
      FOR UPDATE OF p FOR SHARE OF cl`,
    [tokenHash, empresaId],
  )).rows[0];
  if (daFesta) {
    // A consulta pode ter esperado a pessoa enquanto "Gerar link novo" revogava este link: ele é relido, já com a pessoa presa.
    // SKIP LOCKED: link sendo trocado agora também recusa, sem esperar (o painel segura o link e ainda pede a pessoa).
    const link = await tx.query(
      "SELECT 1 FROM festa_links_area WHERE id = $1::uuid AND revogado_em IS NULL AND expira_em > clock_timestamp() FOR SHARE SKIP LOCKED",
      [daFesta.link_id]);
    if (link.rowCount !== 1) return RECUSADO;
    linha = daFesta;
    origem = { tipo: "festa", linkId: daFesta.link_id };
  } else if (deps.linkCliente) {
    // A entrada pode criar o contratante: toda recusa até a emissão do código desfaz a criação (recusar, abaixo).
    await tx.query("SAVEPOINT entrada_link_cliente");
    const doCliente = await linhaPeloLinkDoCliente(tx, { ...deps, linkCliente: deps.linkCliente }, empresaId, tokenHash, documento);
    if (!doCliente) {
      await tx.query("ROLLBACK TO SAVEPOINT entrada_link_cliente");
      return RECUSADO;
    }
    linha = doCliente.linha;
    origem = { tipo: "cliente", linkId: doCliente.linkClienteId };
  }
  if (!linha || !origem) return RECUSADO;
  const peloCliente = origem.tipo === "cliente";
  const recusar = async (recusa: RecusaArea) => {
    if (peloCliente) await tx.query("ROLLBACK TO SAVEPOINT entrada_link_cliente");
    return recusa;
  };

  if (linha.papel === "CONTRATANTE") {
    if (!documentoConfere(documento, { tipo: linha.tipo_pessoa, cpf: linha.cpf, cnpj: linha.cnpj }, deps.pepper)) return recusar(RECUSADO);
  } else if (linha.documento_hash) {
    if (!documento || !hashesIguais(hashDocumentoPessoa(documento, deps.pepper), linha.documento_hash.trim())) return recusar(RECUSADO);
  }

  const uso = (await tx.query<{ hora: number; dia: number; erros: number }>(
    `SELECT count(*) FILTER (WHERE criado_em > clock_timestamp() - interval '1 hour')::int AS hora,
            count(*)::int AS dia, coalesce(sum(tentativas), 0)::int AS erros
       FROM validacoes_identidade_cliente
      WHERE festa_pessoa_id = $1::uuid AND criado_em > clock_timestamp() - interval '24 hours'`,
    [linha.pessoa_id],
  )).rows[0];
  if (uso.hora >= CODIGOS_POR_HORA || uso.dia >= CODIGOS_POR_DIA || uso.erros >= ERROS_POR_DIA) return recusar({ ok: false, motivo: "LIMITE" });

  const destino = linha.papel === "CONTRATANTE" ? linha.whatsapp_cliente : linha.whatsapp_pessoa;
  if (!destino) return recusar(RECUSADO);
  if (peloCliente) await tx.query("RELEASE SAVEPOINT entrada_link_cliente");

  await tx.query(
    "UPDATE validacoes_identidade_cliente SET status = 'CANCELADA' WHERE festa_pessoa_id = $1::uuid AND status = 'PENDENTE'",
    [linha.pessoa_id],
  );
  const codigo = (deps.gerarCodigo ?? (() => randomInt(0, 1_000_000).toString().padStart(6, "0")))();
  const expiraEm = new Date(Date.now() + CODIGO_TTL_MS).toISOString();
  // Emissão trava o cadastro do contratante (FOR SHARE OF cl) e a pessoa (FOR UPDATE OF p) até o COMMIT: uma troca de
  // contato concorrente espera e, ao entrar, cancela este código (gatilhos da 123).
  // O código só leva o link que o pediu depois da 161: ela entra quando todas as instâncias já sabem ler esse formato
  // (--portao-161). Antes dela vai o formato de sempre, que a versão anterior confirma durante um deploy ou uma volta de versão.
  const codigoHash = hashCodigoArea(codigo, deps.pepper, {
    clienteId: linha.cliente_id, destino, codigoExpiraEm: expiraEm, origem: (await linkClienteInstalado(tx)) ? origem : null,
  });
  const criada = (await tx.query<{ id: string }>(
    `INSERT INTO validacoes_identidade_cliente (cliente_id, finalidade, festa_pessoa_id, canal, status, codigo_hash, codigo_expira_em, max_tentativas, max_envios, criado_em)
     VALUES ($1::uuid, 'AREA_FAMILIA', $2::uuid, 'WHATSAPP', 'PENDENTE', $3, $4::timestamptz, $5, 1, clock_timestamp())
     RETURNING id::text AS id`,
    [linha.cliente_id, linha.pessoa_id, codigoHash, expiraEm, MAX_TENTATIVAS_CODIGO],
  )).rows[0];

  await deps.enviarOtp({ validacaoId: criada.id, canal: "WHATSAPP", destino, codigo, expiraEm });
  await registrarEnvioOtp(criada.id, tx);
  return { ok: true, validacaoId: criada.id, destinoMascarado: mascararTelefoneIdentidade(destino), expiraEm };
}

type LinhaValidacao = {
  id: string;
  status: string;
  cliente_id: string;
  canal: "WHATSAPP" | "SMS" | "EMAIL" | null;
  codigo_hash: string | null;
  codigo_expira_em: Date | string | null;
  vencido: boolean;
  pessoa_id: string;
  festa_id: string;
  empresa_id: string;
  acesso: boolean;
  erros: number;
  destino: string | null;
};

export type EntradaArea = { ok: true; token: string; sessaoId: string; expiraEm: Date; lembrar: boolean };

/**
 * Passo 2: código. Na MESMA transação: sessão nova (prazo calculado no banco, nunca depois do fechamento da área) e a
 * validação PENDENTE → CONSUMIDA apontando para ela (sem prova solta reaproveitável). Código errado conta tentativa e
 * a rota faz COMMIT dessa contagem.
 */
export async function confirmarEntrada(
  tx: DbExecutor,
  deps: Pick<DependenciasArea, "pepper" | "linkCliente">,
  input: { empresaCodigo: string; validacaoId: string; codigo: string; lembrar: boolean; aparelho: string | null },
): Promise<EntradaArea | RecusaArea> {
  if (!/^\d{6}$/.test(input.codigo)) return { ok: false, motivo: "CODIGO_INCORRETO" };
  const empresaId = await empresaDaArea(tx, input.empresaCodigo);
  if (!empresaId) return RECUSADO;
  // Travas na ordem do painel, das ações da família e do pedido de código: empresa → festa → pessoa → código. A sessão gravada no
  // fim pede KEY SHARE nas três primeiras pelas chaves estrangeiras; presas só depois do código, cruzariam com um pedido novo.
  // O código é lido depois da espera: cancelado por esse pedido, recusa.
  const alvo = (await tx.query<{ pessoa_id: string; festa_id: string }>(
    `SELECT p.id::text AS pessoa_id, p.festa_id::text AS festa_id
       FROM validacoes_identidade_cliente v JOIN festa_pessoas p ON p.id = v.festa_pessoa_id
      WHERE v.id = $1::uuid AND v.finalidade = 'AREA_FAMILIA' AND p.empresa_id = $2::uuid`,
    [input.validacaoId, empresaId],
  )).rows[0];
  if (!alvo) return RECUSADO;
  await tx.query("SELECT 1 FROM empresas WHERE id = $1::uuid FOR KEY SHARE", [empresaId]);
  await tx.query("SELECT 1 FROM festas WHERE id = $1::uuid FOR KEY SHARE", [alvo.festa_id]);
  await tx.query("SELECT 1 FROM festa_pessoas WHERE id = $1::uuid FOR KEY SHARE", [alvo.pessoa_id]);
  const { rows } = await tx.query<LinhaValidacao>(
    `SELECT v.id::text AS id, v.status, v.cliente_id::text AS cliente_id, v.canal, v.codigo_hash, v.codigo_expira_em,
            v.codigo_expira_em <= clock_timestamp() AS vencido,
            p.id::text AS pessoa_id, p.festa_id::text AS festa_id, p.empresa_id::text AS empresa_id,
            CASE WHEN p.papel = 'CONTRATANTE' THEN cl.whatsapp ELSE p.whatsapp END AS destino,
            (${SQL_ACESSO_ABERTO}) AS acesso,
            (SELECT coalesce(sum(o.tentativas), 0)::int FROM validacoes_identidade_cliente o
              WHERE o.festa_pessoa_id = p.id AND o.criado_em > clock_timestamp() - interval '24 hours') AS erros
       FROM validacoes_identidade_cliente v
       JOIN festa_pessoas p ON p.id = v.festa_pessoa_id
       ${SQL_JUNCAO_FESTA}
      WHERE v.id = $1::uuid AND v.finalidade = 'AREA_FAMILIA' AND p.empresa_id = $2::uuid
      FOR UPDATE OF v`,
    [input.validacaoId, empresaId],
  );
  const v = rows[0];
  if (!v || v.status !== "PENDENTE" || v.vencido || !v.acesso || !v.codigo_hash || !v.codigo_expira_em || !v.canal || !v.destino) return RECUSADO;
  const links = await linksDaPessoa(tx, v.pessoa_id, v.id, deps.linkCliente !== undefined);
  if (!links.some((l) => l.ativo)) return RECUSADO;

  // O código só confere com o WhatsApp ATUAL da pessoa: enviado a um número que mudou depois, não abre sessão (AF-R1).
  // A troca de contato também cancela a validação pendente (gatilhos da 123) e, se vier agora, espera o FOR UPDATE OF v
  // desta transação e derruba a sessão criada aqui.
  // E só vale com o link que o pediu, ainda ativo: outro link ativo da mesma pessoa (de festa, do cliente ou o que entrou no
  // lugar dele) não mantém vivo o código de um link revogado. Por isso trocar o link não precisa cancelar o código, o que
  // cruzaria travas com uma confirmação em curso. Código certo de link revogado é a recusa comum, sem contar tentativa e antes do
  // limite diário: a resposta não muda conforme a pessoa tenha ou não outro link.
  const { codigo_hash: codigoHash, cliente_id: clienteId, destino } = v;
  const codigoExpiraEm = new Date(v.codigo_expira_em).toISOString();
  const confere = (origem: OrigemCodigo | null) =>
    hashesIguais(hashCodigoArea(input.codigo, deps.pepper, { clienteId, destino, codigoExpiraEm, origem }), codigoHash);
  const daOrigem = links.find((l) => confere({ tipo: l.tipo, linkId: l.id }));
  const semOrigem = !daOrigem && confere(null);
  // Formato sem origem (antes da 161, ou pendente quando ela entrou): só um link de festa ativo por vez pode tê-lo pedido. Vale se
  // há um ativo e nenhum caiu desde então; com uma troca no meio não dá para saber qual pediu, e recusa.
  const origemAtiva = daOrigem ? daOrigem.ativo
    : links.some((l) => l.tipo === "festa" && l.ativo) && !links.some((l) => l.caiu_depois);
  if ((daOrigem || semOrigem) && !origemAtiva) return RECUSADO;
  if (v.erros >= ERROS_POR_DIA) return { ok: false, motivo: "LIMITE" };
  if (!daOrigem && !semOrigem) {
    await registrarTentativaInvalida(v.id, tx);
    return { ok: false, motivo: "CODIGO_INCORRETO" };
  }

  const token = gerarTokenArea();
  const sessao = (await tx.query<{ id: string; expira_em: Date }>(
    `INSERT INTO area_familia_sessoes (pessoa_id, festa_id, empresa_id, validacao_id, token_hash, lembrar, expira_em, aparelho)
     SELECT p.id, p.festa_id, p.empresa_id, $2::uuid, $3, $4::boolean,
            LEAST(now() + CASE WHEN $4::boolean THEN interval '30 days' ELSE interval '12 hours' END, ${SQL_FECHAMENTO_AREA}), $5
       FROM festa_pessoas p ${SQL_JUNCAO_FESTA}
      WHERE p.id = $1::uuid
     RETURNING id::text AS id, expira_em`,
    [v.pessoa_id, v.id, hashTokenArea(token), input.lembrar, input.aparelho],
  )).rows[0];
  const consumida = await tx.query(
    `UPDATE validacoes_identidade_cliente
        SET status = 'CONSUMIDA', confirmado_em = now(), token_prova_hash = $2, prova_expira_em = now() + interval '1 second',
            consumido_em = now(), consumido_por_area_sessao_id = $3::uuid, codigo_hash = NULL
      WHERE id = $1::uuid AND status = 'PENDENTE'`,
    [v.id, hashProvaIdentidadeToken(randomBytes(32).toString("base64url")), sessao.id],
  );
  if (consumida.rowCount !== 1) throw new Error("AREA_FAMILIA_CONSUMO_CONCORRENTE");
  await tx.query(
    `INSERT INTO area_familia_eventos (festa_id, empresa_id, pessoa_id, autor_pessoa_id, tipo) VALUES ($1::uuid, $2::uuid, $3::uuid, $3::uuid, 'ENTRADA')`,
    [v.festa_id, v.empresa_id, v.pessoa_id],
  );
  return { ok: true, token, sessaoId: sessao.id, expiraEm: new Date(sessao.expira_em), lembrar: input.lembrar };
}

export type SessaoArea = {
  sessaoId: string;
  pessoaId: string;
  festaId: string;
  empresaId: string;
  papel: "CONTRATANTE" | "SEGUNDO_RESPONSAVEL";
  primeiroNome: string;
};

/**
 * Sessão do cookie: ativa, da empresa do endereço e com o acesso ainda aberto. Prazo vencido só recusa (não há motivo
 * PRAZO). Marca o uso no máximo a cada 5 minutos (`marcarUso: false`: só lê, sem gravar).
 *
 * Com `travar` (dentro de transação), prende a pessoa e a sessão (FOR SHARE) até o fim da transação: quem tenta revogar
 * (sair, troca de contato, remoção, desconectar todos) espera o COMMIT, e uma revogação já confirmada durante a espera
 * faz a releitura falhar (o PostgreSQL reavalia o WHERE na versão nova da linha).
 */
export async function lerSessao(
  conexao: DbExecutor, empresaCodigo: string, token: string | null | undefined, opcoes?: { travar?: boolean; marcarUso?: boolean },
): Promise<SessaoArea | null> {
  if (!token || !FORMATO_TOKEN_AREA.test(token) || !CODIGO_EMPRESA_AREA.test(empresaCodigo)) return null;
  const { rows } = await conexao.query<{
    id: string; pessoa_id: string; festa_id: string; empresa_id: string; papel: SessaoArea["papel"]; nome: string | null; tocar: boolean;
  }>(
    `SELECT s.id::text AS id, p.id::text AS pessoa_id, p.festa_id::text AS festa_id, p.empresa_id::text AS empresa_id, p.papel,
            CASE WHEN p.papel = 'CONTRATANTE' THEN coalesce(cl.representante_nome, cl.nome_completo) ELSE p.nome END AS nome,
            s.ultimo_uso_em < clock_timestamp() - interval '5 minutes' AS tocar
       FROM area_familia_sessoes s
       JOIN empresas e ON e.id = s.empresa_id AND e.codigo = $2 AND e.status = 'ATIVA'
       JOIN festa_pessoas p ON p.id = s.pessoa_id
       ${SQL_JUNCAO_FESTA}
      WHERE s.token_hash = $1 AND s.revogada_em IS NULL AND s.expira_em > clock_timestamp() AND ${SQL_ACESSO_ABERTO}`,
    [hashTokenArea(token), empresaCodigo],
  );
  const s = rows[0];
  if (!s) return null;
  if (opcoes?.travar) {
    // Mesma ordem dos gatilhos da 123 (pessoa → sessões), para não cruzar travas com troca de contato ou remoção.
    const pessoa = await conexao.query("SELECT 1 FROM festa_pessoas WHERE id = $1::uuid AND removido_em IS NULL FOR SHARE", [s.pessoa_id]);
    const sessao = await conexao.query(
      "SELECT 1 FROM area_familia_sessoes WHERE id = $1::uuid AND revogada_em IS NULL AND expira_em > clock_timestamp() FOR SHARE", [s.id]);
    if (pessoa.rowCount !== 1 || sessao.rowCount !== 1) return null;
  }
  if (s.tocar && opcoes?.marcarUso !== false) {
    await conexao.query("UPDATE area_familia_sessoes SET ultimo_uso_em = clock_timestamp() WHERE id = $1::uuid AND revogada_em IS NULL", [s.id]);
  }
  return {
    sessaoId: s.id, pessoaId: s.pessoa_id, festaId: s.festa_id, empresaId: s.empresa_id, papel: s.papel,
    primeiroNome: (s.nome ?? "").trim().split(/\s+/)[0] ?? "",
  };
}

/** Sair deste aparelho. */
export async function sair(tx: DbExecutor, sessao: SessaoArea) {
  const r = await tx.query(
    "UPDATE area_familia_sessoes SET revogada_em = clock_timestamp(), motivo_revogacao = 'SAIR' WHERE id = $1::uuid AND revogada_em IS NULL",
    [sessao.sessaoId],
  );
  if (r.rowCount === 1) {
    await tx.query(
      `INSERT INTO area_familia_eventos (festa_id, empresa_id, pessoa_id, autor_pessoa_id, tipo) VALUES ($1::uuid, $2::uuid, $3::uuid, $3::uuid, 'SAIR')`,
      [sessao.festaId, sessao.empresaId, sessao.pessoaId],
    );
  }
}

/** Sair de todos os aparelhos DESTA pessoa (o outro responsável continua conectado). */
export async function sairDeTodos(tx: DbExecutor, sessao: SessaoArea) {
  await tx.query("SELECT kidmais_123_derrubar_sessoes($1::uuid, $2::uuid, 'SAIR_DE_TODOS')", [sessao.festaId, sessao.pessoaId]);
  await tx.query(
    `INSERT INTO area_familia_eventos (festa_id, empresa_id, pessoa_id, autor_pessoa_id, tipo) VALUES ($1::uuid, $2::uuid, $3::uuid, $3::uuid, 'SAIR_DE_TODOS')`,
    [sessao.festaId, sessao.empresaId, sessao.pessoaId],
  );
}
