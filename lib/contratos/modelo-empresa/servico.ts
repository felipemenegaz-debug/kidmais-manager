import { createHash } from "node:crypto";
import type { DbExecutor } from "../../db/contracts.ts";
import type { ArquivoValidado } from "../../importacao-contrato/arquivo.ts";
import { PacoteAdminError } from "../../comercial/pacotes-admin.ts";
import { exigirGestaoNoTenant, type TenantComprovado } from "../../saas/provar-tenant.ts";
import { gerarPdfContratoOficial } from "../documento/oficial/pdf.ts";
import { CAMPOS_OBRIGATORIOS, REGRA_OBRIGATORIOS } from "./campos.ts";
import { conteudoModeloSchema, conteudoEdicaoSchema, conteudoRascunhoSchema, problemasDoConteudo, type ConteudoModelo } from "./conteudo.ts";
import { trechosIncompativeisPj, type TrechoIncompativelPj } from "./compatibilidade-pj.ts";
import { CODIGO_PENDENCIA, aplicarContratada, comMarcasDaPrevia, contratadaEfetiva, mensagemPendencias, pendenciasPublicacao, type ContratadaConferida } from "./contratada.ts";
import { ESQUELETO_CONTRATO, NOME_RASCUNHO_DO_ZERO, mensagemMarcas, trechosAEscrever } from "./esqueleto.ts";
import { SNAPSHOT_EXEMPLO } from "./exemplo.ts";
import type { LeituraContrato } from "./leitura.ts";
import { renderizarModeloEmpresa } from "./renderizar.ts";

/**
 * Modelo de contrato da empresa (072), a partir do contrato em PDF da loja (importação 071, tipo MODELO_CONTRATO).
 * Rascunho → revisão humana (texto e campos) → prévia em PDF com dados fictícios → publicação com aprovação
 * registrada. Publicar cria uma versão nova ATIVA e marca a anterior SUBSTITUIDA; contratos já gerados não mudam
 * (o PDF de cada versão contratual fica guardado). Tudo no Tenant Context do chamador.
 */
type Contexto = { empresaId: string; usuarioId: string; requestId: string };

export class ModeloContratoError extends PacoteAdminError {}

function recusar(codigo: string, mensagem: string, status: number): never {
  throw new ModeloContratoError(codigo, mensagem, status);
}

export type ResultadoLeituraContrato = { ok: true; leitura: LeituraContrato; modelo: string; provedor: string } | { ok: false; aviso: string };
/** envioId: UUID de cada clique em Salvar (opcional; clientes antigos não mandam), gravado com a versão para a tela conferir se o envio chegou. */
export type RevisaoModelo = { conteudo: ConteudoModelo; avisos: string[]; envioId?: string };

export async function migration072Aplicada(tx: DbExecutor) {
  const r = await tx.query<{ ok: boolean }>(`SELECT to_regclass('public.modelos_contrato_empresa') IS NOT NULL AS ok`);
  return Boolean(r.rows[0]?.ok);
}

async function exigir072(tx: DbExecutor) {
  if (!(await migration072Aplicada(tx))) recusar("MIGRACAO_PENDENTE", "A atualização do banco para modelos de contrato (071 e 072) ainda não foi aplicada.", 503);
}

export type ModeloAtivo = { id: string; versao: number; conteudo: ConteudoModelo; aprovadoEm: string };

/** Modelo ATIVO da empresa, ou null (sem 072 também é null: a empresa segue como antes). */
export async function modeloContratoAtivo(tx: DbExecutor, empresaId: string): Promise<ModeloAtivo | null> {
  if (!(await migration072Aplicada(tx))) return null;
  const r = await tx.query<{ id: string; versao: number; conteudo: ConteudoModelo; aprovado_em: Date }>(
    `SELECT id::text AS id, versao, conteudo, aprovado_em FROM modelos_contrato_empresa WHERE empresa_id = $1::uuid AND situacao = 'ATIVO'`,
    [empresaId],
  );
  const l = r.rows[0];
  if (!l) return null;
  const conteudo = conteudoModeloSchema.parse(l.conteudo);
  return { id: l.id, versao: Number(l.versao), conteudo, aprovadoEm: new Date(l.aprovado_em).toISOString() };
}

/** R2-2: trechos do modelo ATIVO da empresa que qualificam o contratante como PF. Sem modelo ativo (ou sem 072): nenhum. */
export async function trechosModeloAtivoIncompativeisPj(tx: DbExecutor, empresaId: string): Promise<TrechoIncompativelPj[]> {
  const modelo = await modeloContratoAtivo(tx, empresaId);
  return modelo ? trechosIncompativeisPj(modelo.conteudo) : [];
}

type LinhaImp = { id: string; situacao: string; arquivo_nome: string; versao: number; modelo: string | null; metodo: string | null; avisos: string[]; revisao: RevisaoModelo | null; criado_em: Date; publicado_em: Date | null; resultado: Record<string, unknown> | null; origem: { modeloId?: unknown; versao?: unknown } | null };
// origem: só do rascunho de correção (de qual versão partiu); a leitura da IA das importações comuns não sai daqui.
const COLUNAS = `id::text AS id, situacao, arquivo_nome, versao, modelo, metodo, avisos, revisao, criado_em, publicado_em, resultado,
  CASE WHEN metodo = 'CORRECAO' THEN leitura END AS origem`;

/**
 * Rascunho de CORREÇÃO do modelo em uso (sem migration): mesma tabela e mesmas situações das importações, marcado por
 * `metodo`. Não tem PDF: as colunas obrigatórias do arquivo guardam o texto da versão corrigida (JSON, com o próprio
 * SHA-256), e `leitura` guarda de qual versão ele partiu. Nunca vai à IA (ver arquivoDaImportacaoContrato).
 */
export const METODO_CORRECAO = "CORRECAO";
/** Rascunho "Criar do zero" (área Documentos, 07/12/2026): mesmo caminho da correção, sem PDF e sem IA, a partir do esqueleto. */
export const METODO_DO_ZERO = "DO_ZERO";

function resumo(l: LinhaImp) {
  return {
    id: l.id, situacao: l.situacao, arquivoNome: l.arquivo_nome, versao: Number(l.versao), modelo: l.modelo, avisos: l.avisos ?? [],
    revisao: l.revisao, resultado: l.resultado, criadoEm: new Date(l.criado_em).toISOString(), publicadoEm: l.publicado_em ? new Date(l.publicado_em).toISOString() : null,
    correcao: l.metodo === METODO_CORRECAO,
    doZero: l.metodo === METODO_DO_ZERO,
    correcaoDe: l.metodo === METODO_CORRECAO && l.origem ? { modeloId: String(l.origem.modeloId), versao: Number(l.origem.versao) } : null,
  };
}

export async function registrarImportacaoContrato(tx: DbExecutor, ctx: Contexto, arquivo: ArquivoValidado) {
  await exigir072(tx);
  if (arquivo.contentType !== "application/pdf") recusar("ARQUIVO_INVALIDO", "Envie o contrato em PDF.", 415);
  const r = await tx.query<{ id: string }>(
    `INSERT INTO importacoes_comerciais (empresa_id, tipo, arquivo_nome, arquivo_sha256, arquivo_bytes, criado_por)
     VALUES ($1::uuid, 'MODELO_CONTRATO', $2, $3, $4, $5::uuid) RETURNING id::text AS id`,
    [ctx.empresaId, arquivo.nomeSeguro.slice(0, 200), arquivo.sha256, Buffer.from(arquivo.bytes), ctx.usuarioId],
  );
  return r.rows[0].id;
}

export async function arquivoDaImportacaoContrato(tx: DbExecutor, empresaId: string, id: string): Promise<ArquivoValidado> {
  const r = await tx.query<{ arquivo_nome: string; arquivo_bytes: Buffer; arquivo_sha256: string; situacao: string; metodo: string | null }>(
    `SELECT arquivo_nome, arquivo_bytes, arquivo_sha256, situacao, metodo FROM importacoes_comerciais
      WHERE id = $1::uuid AND empresa_id = $2::uuid AND tipo = 'MODELO_CONTRATO'`,
    [id, empresaId],
  );
  const l = r.rows[0] ?? recusar("NAO_ENCONTRADO", "Importação não encontrada nesta empresa.", 404);
  if (l.situacao !== "RASCUNHO") recusar("IMPORTACAO_ENCERRADA", "Esta importação já foi publicada ou descartada.", 409);
  // Rascunho de correção não tem PDF: o arquivo guardado é o texto da versão corrigida, nunca vai à IA.
  if (l.metodo === METODO_CORRECAO) recusar("CORRECAO_SEM_PDF", "Este rascunho corrige o modelo em uso e não tem PDF para ler de novo.", 409);
  if (l.metodo === METODO_DO_ZERO) recusar("DO_ZERO_SEM_PDF", "Este rascunho foi criado do zero e não tem PDF para ler.", 409);
  const bytes = new Uint8Array(l.arquivo_bytes);
  return { contentType: "application/pdf", nomeSeguro: l.arquivo_nome, tamanhoBytes: bytes.length, sha256: l.arquivo_sha256, bytes };
}

export async function gravarLeituraContrato(tx: DbExecutor, ctx: Contexto, id: string, resultado: ResultadoLeituraContrato) {
  const revisao: RevisaoModelo | null = resultado.ok ? { conteudo: resultado.leitura.conteudo, avisos: resultado.leitura.avisos } : null;
  const r = await tx.query<LinhaImp>(
    `UPDATE importacoes_comerciais
        SET leitura = $3::jsonb, revisao = $4::jsonb, metodo = $5, provedor = $6, modelo = $7, avisos = $8::jsonb, versao = versao + 1
      WHERE id = $1::uuid AND empresa_id = $2::uuid AND tipo = 'MODELO_CONTRATO' AND situacao = 'RASCUNHO'
      RETURNING ${COLUNAS}`,
    [id, ctx.empresaId, resultado.ok ? JSON.stringify(resultado.leitura) : null, revisao ? JSON.stringify(revisao) : null,
      resultado.ok ? "VISAO" : null, resultado.ok ? resultado.provedor : null, resultado.ok ? resultado.modelo : null,
      JSON.stringify(resultado.ok ? [] : [resultado.aviso])],
  );
  return resumo(r.rows[0] ?? recusar("NAO_ENCONTRADO", "Importação não encontrada nesta empresa.", 404));
}

export async function lerImportacaoContrato(tx: DbExecutor, empresaId: string, id: string) {
  await exigir072(tx);
  const r = await tx.query<LinhaImp>(`SELECT ${COLUNAS} FROM importacoes_comerciais WHERE id = $1::uuid AND empresa_id = $2::uuid AND tipo = 'MODELO_CONTRATO'`, [id, empresaId]);
  return resumo(r.rows[0] ?? recusar("NAO_ENCONTRADO", "Importação não encontrada nesta empresa.", 404));
}

/** Painel: modelo ativo, versões anteriores e rascunhos em revisão. */
export async function painelModeloContrato(tx: DbExecutor, empresaId: string) {
  if (!(await migration072Aplicada(tx))) return { migracaoPendente: true, ativo: null, versoes: [], rascunhos: [] };
  const ativo = await modeloContratoAtivo(tx, empresaId);
  // id: sem modelo ativo, a tela corrige a última versão pelo histórico (conferida no servidor).
  const versoes = await tx.query<{ id: string; versao: number; situacao: string; aprovado_em: Date }>(
    `SELECT id::text AS id, versao, situacao, aprovado_em FROM modelos_contrato_empresa WHERE empresa_id = $1::uuid ORDER BY versao DESC LIMIT 20`, [empresaId]);
  const rascunhos = await tx.query<LinhaImp>(
    `SELECT ${COLUNAS} FROM importacoes_comerciais WHERE empresa_id = $1::uuid AND tipo = 'MODELO_CONTRATO' AND situacao = 'RASCUNHO' ORDER BY criado_em DESC LIMIT 10`,
    [empresaId]);
  return {
    migracaoPendente: false,
    ativo,
    versoes: versoes.rows.map((v) => ({ id: v.id, versao: Number(v.versao), situacao: v.situacao, aprovadoEm: new Date(v.aprovado_em).toISOString() })),
    rascunhos: rascunhos.rows.map((l) => ({ ...resumo(l), revisao: null })),
  };
}

export async function salvarRevisaoContrato(tx: DbExecutor, ctx: Contexto, id: string, versao: number, revisao: RevisaoModelo) {
  await exigir072(tx);
  // Rascunho: razão social e cidade da assinatura podem ficar vazias (pendências da publicação, nunca inventadas).
  const conteudo = conteudoRascunhoSchema.parse(revisao.conteudo);
  const r = await tx.query<LinhaImp>(
    `UPDATE importacoes_comerciais SET revisao = $4::jsonb, versao = versao + 1
      WHERE id = $1::uuid AND empresa_id = $2::uuid AND tipo = 'MODELO_CONTRATO' AND versao = $3 AND situacao = 'RASCUNHO'
      RETURNING ${COLUNAS}`,
    [id, ctx.empresaId, versao, JSON.stringify({ conteudo, avisos: revisao.avisos, ...(revisao.envioId ? { envioId: revisao.envioId } : {}) })],
  );
  if (!r.rows[0]) {
    await lerImportacaoContrato(tx, ctx.empresaId, id);
    recusar("VERSAO_DESATUALIZADA", "Este rascunho foi alterado em outra tela. Recarregue antes de salvar.", 409);
  }
  return resumo(r.rows[0]);
}

type OpcoesPrevia = {
  semPerfil?: boolean; marca?: { kidmais: boolean; nome: string | null };
  /** "Ver em PDF" do contrato em uso: identifica no PDF a versão ATIVA mostrada (revisão Astra r1). Sem isto, prévia de rascunho. */
  modelo?: { id: string; versao: number };
};

/** Acréscimo ao aviso da prévia quando há marca de dado a preencher. */
export const AVISO_PREVIA_A_PREENCHER = "Há dados a preencher antes de publicar.";

/**
 * Documento da prévia (antes do PDF), puro e testável. Quem chama já compôs a contratada (Gestão) ou usa o bloco do
 * modelo (sem Gestão: aviso "sem os dados do perfil"). Razão social ou cidade da assinatura vazia ou com 1 caractere
 * (valor já composto) não recusa mais: sai com a marca "[… a preencher]" no lugar (decisão de Felipe, 04/12/2026), só
 * neste conteúdo de prévia; o rascunho de entrada não muda e a publicação continua recusando a pendência.
 */
export function documentoDaPrevia(conteudo: ConteudoModelo, opcoes: OpcoesPrevia = {}) {
  const rascunho = conteudoEdicaoSchema.parse(conteudo);
  const marcado = comMarcasDaPrevia(rascunho);
  const valido = conteudoModeloSchema.parse(marcado.conteudo);
  const problemas = problemasDoConteudo(valido);
  if (problemas.some((p) => p.includes("não existe"))) recusar("CAMPO_DESCONHECIDO", problemas.join(" "), 409);
  const documento = renderizarModeloEmpresa(
    { id: opcoes.modelo?.id ?? "00000000-0000-4000-8000-000000000000", versao: opcoes.modelo?.versao ?? 1, conteudo: valido },
    { snapshot: SNAPSHOT_EXEMPLO, numeroVersao: 1, snapshotHash: "0".repeat(64), geradoEm: new Date().toISOString() },
  );
  const aviso = opcoes.semPerfil
    ? "PRÉVIA COM DADOS FICTÍCIOS E SEM OS DADOS DO PERFIL — sem valor contratual."
    : "PRÉVIA COM DADOS FICTÍCIOS — sem valor contratual.";
  documento.avisoHomologacao = marcado.pendencias.length ? `${aviso} ${AVISO_PREVIA_A_PREENCHER}` : aviso;
  documento.marca = opcoes.marca;
  return documento;
}

/** PDF de prévia com dados fictícios, no mesmo gerador do contrato real. Não grava nada. */
export function previaModeloContrato(conteudo: ConteudoModelo, opcoes: OpcoesPrevia = {}) {
  return gerarPdfContratoOficial(documentoDaPrevia(conteudo, opcoes), { logo: false });
}

export async function descartarImportacaoContrato(tx: DbExecutor, ctx: Contexto, id: string) {
  await exigir072(tx);
  const r = await tx.query(
    `UPDATE importacoes_comerciais SET situacao = 'DESCARTADA', descartado_em = clock_timestamp()
      WHERE id = $1::uuid AND empresa_id = $2::uuid AND tipo = 'MODELO_CONTRATO' AND situacao = 'RASCUNHO' RETURNING id`,
    [id, ctx.empresaId],
  );
  if (!r.rowCount) recusar("IMPORTACAO_ENCERRADA", "Esta importação já foi publicada ou descartada.", 409);
}

/**
 * Publica o rascunho como nova versão ATIVA. Exige: versão da revisão atual, nenhum problema no conteúdo, a
 * confirmação explícita de quem gere a empresa ("revisei o texto jurídico") e a contratada que a pessoa conferiu
 * (origem, versão do perfil e impressão): recomposta depois da trava; diferente → CONTRATADA_MUDOU. Tudo numa transação.
 */
export async function publicarModeloContrato(
  tx: DbExecutor, ctx: Contexto, id: string, versao: number, aprovacao: { revisadoPorPessoa: true }, conferida: ContratadaConferida,
) {
  await exigir072(tx);
  if (aprovacao.revisadoPorPessoa !== true) recusar("APROVACAO_OBRIGATORIA", "Confirme que revisou o texto do contrato antes de publicar.", 409);
  const imp = await tx.query<{ revisao: RevisaoModelo | null; versao: number; situacao: string }>(
    `SELECT revisao, versao, situacao FROM importacoes_comerciais WHERE id = $1::uuid AND empresa_id = $2::uuid AND tipo = 'MODELO_CONTRATO' FOR UPDATE`,
    [id, ctx.empresaId],
  );
  const l = imp.rows[0] ?? recusar("NAO_ENCONTRADO", "Importação não encontrada nesta empresa.", 404);
  if (l.situacao !== "RASCUNHO") recusar("IMPORTACAO_ENCERRADA", "Esta importação já foi publicada ou descartada.", 409);
  if (Number(l.versao) !== versao) recusar("VERSAO_DESATUALIZADA", "O rascunho mudou desde que você abriu. Recarregue antes de publicar.", 409);
  if (!l.revisao) recusar("SEM_LEITURA", "Este rascunho ainda não tem texto lido do PDF.", 409);
  // Leitura do rascunho gravado: 1 caractere (gravado por um caminho antigo) vira pendência nomeada, não "Dados inválidos".
  const conteudo = conteudoEdicaoSchema.parse(l.revisao.conteudo);
  await tx.query(`SELECT pg_advisory_xact_lock(hashtext('kidmais-072-modelo-contrato'), hashtext($1))`, [ctx.empresaId]);
  // Contratada recomposta sob a trava, a partir do perfil aplicado agora; nunca se publica o que não foi visto.
  const efetiva = await contratadaEfetiva(tx, ctx.empresaId, conteudo);
  if (efetiva.estado === "ERRO") recusar("PERFIL_INDISPONIVEL", efetiva.erro, 409);
  if (efetiva.origem !== conferida.origem || efetiva.perfilVersao !== conferida.perfilVersao || efetiva.sha256 !== conferida.sha256)
    recusar("CONTRATADA_MUDOU", "Os dados da empresa mudaram desde a prévia. Confira e publique de novo.", 409);
  // Marca "[escreva aqui …]" do esqueleto em qualquer texto que vai ao documento (contratada EFETIVA e cidade incluídas)
  // vem antes das pendências e do limite de mensagens: a resposta sempre diz onde ainda falta escrever (revisão Astra r1).
  const marcas = trechosAEscrever(aplicarContratada(conteudo, efetiva));
  if (marcas.length) recusar("MODELO_INCOMPLETO", mensagemMarcas(marcas), 409);
  // Valores EFETIVOS (razão social do perfil quando ele é a origem; cidade da assinatura sempre do modelo).
  const pendencias = pendenciasPublicacao(conteudo, efetiva);
  if (pendencias.length) recusar(CODIGO_PENDENCIA, mensagemPendencias(pendencias), 409);
  // Cláusulas depois da contratada e das pendências: a mesma resposta da prévia para o mesmo conteúdo (revisão Astra r1).
  const problemas = problemasDoConteudo(conteudo);
  if (problemas.length) recusar("MODELO_INCOMPLETO", problemas.slice(0, 4).join(" "), 409);
  // O conteúdo FINAL (com a contratada efetiva) passa de novo pelo schema e pela prova de renderização antes do hash.
  const final = conteudoModeloSchema.parse(aplicarContratada(conteudo, efetiva));
  const problemasFinal = problemasDoConteudo(final);
  if (problemasFinal.length) recusar("MODELO_INCOMPLETO", problemasFinal.slice(0, 4).join(" "), 409);
  previaModeloContrato(final);
  const anterior = await tx.query<{ id: string; versao: number }>(
    `SELECT id::text AS id, versao FROM modelos_contrato_empresa WHERE empresa_id = $1::uuid ORDER BY versao DESC LIMIT 1`, [ctx.empresaId]);
  const proxima = Number(anterior.rows[0]?.versao ?? 0) + 1;
  await tx.query(`UPDATE modelos_contrato_empresa SET situacao = 'SUBSTITUIDO', substituido_em = clock_timestamp() WHERE empresa_id = $1::uuid AND situacao = 'ATIVO'`, [ctx.empresaId]);
  const json = JSON.stringify(final);
  const conteudoSha256 = createHash("sha256").update(json).digest("hex");
  const novo = await tx.query<{ id: string }>(
    `INSERT INTO modelos_contrato_empresa (empresa_id, versao, conteudo, conteudo_sha256, importacao_id, aprovado_por)
     VALUES ($1::uuid, $2, $3::jsonb, $4, $5::uuid, $6::uuid) RETURNING id::text AS id`,
    [ctx.empresaId, proxima, json, conteudoSha256, id, ctx.usuarioId],
  );
  await tx.query(
    `UPDATE importacoes_comerciais SET situacao = 'PUBLICADA', publicado_em = clock_timestamp(), publicado_por = $3::uuid, resultado = $4::jsonb
      WHERE id = $1::uuid AND empresa_id = $2::uuid`,
    [id, ctx.empresaId, ctx.usuarioId, JSON.stringify({ modeloId: novo.rows[0].id, versao: proxima })],
  );
  await tx.query(
    `INSERT INTO auditoria (ator_tipo, usuario_id, acao, entidade_tipo, entidade_id, dados_antes, dados_depois, justificativa, origem, request_id)
     VALUES ('USUARIO', $1::uuid, 'MODELO_CONTRATO_PUBLICADO', 'MODELO_CONTRATO', $2::uuid, $3::jsonb, $4::jsonb, 'Modelo de contrato da empresa revisado e aprovado', 'COMERCIAL', $5::uuid)`,
    [ctx.usuarioId, novo.rows[0].id, JSON.stringify({ empresaId: ctx.empresaId, versaoAnterior: anterior.rows[0]?.versao ?? null }),
      JSON.stringify({
        empresaId: ctx.empresaId, versao: proxima, importacaoId: id,
        contratada: { origem: efetiva.origem, perfilVersao: efetiva.perfilVersao }, conteudoSha256,
        obrigatorios: CAMPOS_OBRIGATORIOS.length, regraObrigatorios: REGRA_OBRIGATORIOS,
      }), ctx.requestId],
  );
  return { modeloId: novo.rows[0].id, versao: proxima };
}

type Autor = { usuarioId: string; requestId: string };

/**
 * Modelo ATIVO travado e igual ao que a tela mostrou; senão 409 sem gravar nada. Mesma trava consultiva de
 * publicarModeloContrato (mesma chave): publicar, corrigir e deixar de usar da mesma empresa nunca se cruzam.
 */
async function ativoConferido(tx: DbExecutor, empresaId: string, modeloId: string, semAtivo?: "ULTIMA_VERSAO") {
  await tx.query(`SELECT pg_advisory_xact_lock(hashtext('kidmais-072-modelo-contrato'), hashtext($1))`, [empresaId]);
  const r = await tx.query<{ id: string; versao: number }>(
    `SELECT id::text AS id, versao FROM modelos_contrato_empresa WHERE empresa_id = $1::uuid AND situacao = 'ATIVO' FOR UPDATE`, [empresaId]);
  let alvo = r.rows[0];
  // Sem modelo em uso, a correção parte da última versão do histórico (a tela mostra qual); deixar de usar exige o ativo.
  if (!alvo && semAtivo === "ULTIMA_VERSAO") {
    const ultima = await tx.query<{ id: string; versao: number }>(
      `SELECT id::text AS id, versao FROM modelos_contrato_empresa WHERE empresa_id = $1::uuid ORDER BY versao DESC LIMIT 1`, [empresaId]);
    alvo = ultima.rows[0] ?? recusar("SEM_VERSAO_PUBLICADA", "Esta empresa ainda não publicou modelo próprio para corrigir. Recarregue a tela.", 409);
  }
  if (!alvo) recusar("SEM_MODELO_ATIVO", "Esta empresa não está usando modelo próprio agora. Recarregue a tela.", 409);
  // O banco devolve o uuid em minúsculas; o schema aceita as duas grafias.
  if (alvo.id !== modeloId.toLowerCase()) recusar("MODELO_EM_USO_MUDOU", "O modelo em uso mudou desde que a tela abriu. Recarregue e confira.", 409);
  return { id: alvo.id, versao: Number(alvo.versao) };
}

/**
 * "Corrigir modelo em uso": abre um RASCUNHO com o conteúdo da versão ATIVA (sem a origem da contratada, que a
 * publicação recompõe), para a mesma revisão e a mesma `publicarModeloContrato`. A ativa continua valendo até lá.
 * Sem modelo ativo (depois de "deixar de usar"), parte da ÚLTIMA versão; até publicar, vale a regra sem modelo próprio (documento/fonte.ts).
 * Sem IA e sem PDF. Já havendo rascunho de correção aberto para esta versão, devolve o mesmo (não duplica).
 */
export async function corrigirModeloEmUso(tx: DbExecutor, tenant: TenantComprovado, autor: Autor, modeloId: string) {
  exigirGestaoNoTenant(tenant, "Apenas o proprietário pode corrigir o modelo de contrato.");
  await exigir072(tx);
  const empresaId = tenant.empresaComprovada;
  const ativo = await ativoConferido(tx, empresaId, modeloId, "ULTIMA_VERSAO");
  const aberto = await tx.query<{ id: string }>(
    `SELECT id::text AS id FROM importacoes_comerciais
      WHERE empresa_id = $1::uuid AND tipo = 'MODELO_CONTRATO' AND situacao = 'RASCUNHO' AND metodo = $2 AND leitura->>'modeloId' = $3
      ORDER BY criado_em DESC LIMIT 1`,
    [empresaId, METODO_CORRECAO, ativo.id]);
  if (aberto.rows[0]) return { id: aberto.rows[0].id, reaberto: true };
  const lido = await tx.query<{ conteudo: ConteudoModelo }>(`SELECT conteudo FROM modelos_contrato_empresa WHERE id = $1::uuid`, [ativo.id]);
  const texto = { ...lido.rows[0].conteudo };
  delete texto.contratadaOrigem;
  const conteudo = conteudoRascunhoSchema.parse(texto);
  const bytes = Buffer.from(JSON.stringify(conteudo), "utf8");
  const r = await tx.query<{ id: string }>(
    `INSERT INTO importacoes_comerciais (empresa_id, tipo, arquivo_nome, arquivo_sha256, arquivo_bytes, criado_por, metodo, leitura, revisao)
     VALUES ($1::uuid, 'MODELO_CONTRATO', $2, $3, $4, $5::uuid, $6, $7::jsonb, $8::jsonb) RETURNING id::text AS id`,
    [empresaId, `Correção da versão ${ativo.versao}`, createHash("sha256").update(bytes).digest("hex"), bytes, autor.usuarioId, METODO_CORRECAO,
      JSON.stringify({ modeloId: ativo.id, versao: ativo.versao }), JSON.stringify({ conteudo, avisos: [] })],
  );
  return { id: r.rows[0].id, reaberto: false };
}

/**
 * "Criar do zero" (área Documentos, D-DOC-2 de Felipe, 07/12/2026): abre um RASCUNHO com o esqueleto (títulos comuns e
 * os 7 campos obrigatórios, sem texto jurídico pronto), para a mesma revisão e a mesma `publicarModeloContrato`. Nada
 * muda nos contratos até publicar. Sem IA e sem PDF: as colunas obrigatórias do arquivo guardam o JSON do esqueleto,
 * como na correção. Já havendo rascunho do zero aberto, devolve o mesmo (não duplica). Mesma trava da publicação.
 */
export async function criarModeloDoZero(tx: DbExecutor, tenant: TenantComprovado, autor: Autor) {
  exigirGestaoNoTenant(tenant, "Apenas o proprietário pode criar o modelo de contrato.");
  await exigir072(tx);
  const empresaId = tenant.empresaComprovada;
  await tx.query(`SELECT pg_advisory_xact_lock(hashtext('kidmais-072-modelo-contrato'), hashtext($1))`, [empresaId]);
  const aberto = await tx.query<{ id: string }>(
    `SELECT id::text AS id FROM importacoes_comerciais
      WHERE empresa_id = $1::uuid AND tipo = 'MODELO_CONTRATO' AND situacao = 'RASCUNHO' AND metodo = $2
      ORDER BY criado_em DESC LIMIT 1`,
    [empresaId, METODO_DO_ZERO]);
  if (aberto.rows[0]) return { id: aberto.rows[0].id, reaberto: true };
  const conteudo = conteudoRascunhoSchema.parse(ESQUELETO_CONTRATO);
  const bytes = Buffer.from(JSON.stringify(conteudo), "utf8");
  const r = await tx.query<{ id: string }>(
    `INSERT INTO importacoes_comerciais (empresa_id, tipo, arquivo_nome, arquivo_sha256, arquivo_bytes, criado_por, metodo, revisao)
     VALUES ($1::uuid, 'MODELO_CONTRATO', $2, $3, $4, $5::uuid, $6, $7::jsonb) RETURNING id::text AS id`,
    [empresaId, NOME_RASCUNHO_DO_ZERO, createHash("sha256").update(bytes).digest("hex"), bytes, autor.usuarioId, METODO_DO_ZERO,
      JSON.stringify({ conteudo, avisos: [] })],
  );
  return { id: r.rows[0].id, reaberto: false };
}

/**
 * "Ver em PDF" do contrato em uso (área Documentos): o texto publicado da versão ATIVA com os dados fictícios da prévia.
 * Só leitura, nada gravado; qualquer pessoa da empresa (o painel já mostra o conteúdo publicado a todo o tenant).
 * modeloId = a versão que a tela mostrou; outra → 409, para nunca mostrar um texto diferente do que a pessoa pediu.
 */
export async function pdfDoModeloEmUso(tx: DbExecutor, empresaId: string, modeloId: string, marca?: OpcoesPrevia["marca"]) {
  await exigir072(tx);
  const ativo = await modeloContratoAtivo(tx, empresaId);
  if (!ativo) recusar("SEM_MODELO_ATIVO", "Esta empresa não está usando modelo próprio agora. Recarregue a tela.", 409);
  if (ativo.id !== modeloId.toLowerCase()) recusar("MODELO_EM_USO_MUDOU", "O modelo em uso mudou desde que a tela abriu. Recarregue e confira.", 409);
  const documento = documentoDaPrevia(ativo.conteudo, { marca, modelo: { id: ativo.id, versao: ativo.versao } });
  return { pdf: gerarPdfContratoOficial(documento, { logo: false }), versao: ativo.versao, modeloCodigo: documento.modeloCodigo };
}

/**
 * "Deixar de usar este modelo": a versão ATIVA passa a SUBSTITUIDO (única transição que a 072 aceita; nada é apagado)
 * e a empresa fica sem modelo próprio (`modeloContratoAtivo` → null): pela regra de documento/fonte.ts, outro buffet não
 * gera contratos novos até publicar; a Kidmais volta ao modelo oficial nos pacotes que têm. Histórico, hash e contratos gerados
 * ficam. A próxima publicação segue a numeração. Auditoria: quem, quando (o registro) e qual versão.
 */
export async function desativarModeloContrato(tx: DbExecutor, tenant: TenantComprovado, autor: Autor, modeloId: string) {
  exigirGestaoNoTenant(tenant, "Apenas o proprietário pode deixar de usar o modelo de contrato.");
  await exigir072(tx);
  const empresaId = tenant.empresaComprovada;
  const ativo = await ativoConferido(tx, empresaId, modeloId);
  await tx.query(`UPDATE modelos_contrato_empresa SET situacao = 'SUBSTITUIDO', substituido_em = clock_timestamp() WHERE id = $1::uuid AND situacao = 'ATIVO'`, [ativo.id]);
  await tx.query(
    `INSERT INTO auditoria (ator_tipo, usuario_id, acao, entidade_tipo, entidade_id, dados_antes, dados_depois, justificativa, origem, request_id)
     VALUES ('USUARIO', $1::uuid, 'MODELO_CONTRATO_DESATIVADO', 'MODELO_CONTRATO', $2::uuid, $3::jsonb, $4::jsonb, 'Empresa deixou de usar o modelo de contrato próprio', 'COMERCIAL', $5::uuid)`,
    [autor.usuarioId, ativo.id, JSON.stringify({ empresaId, versao: ativo.versao, situacao: "ATIVO" }),
      JSON.stringify({ empresaId, versao: ativo.versao, situacao: "SUBSTITUIDO", modeloEmUso: null }), autor.requestId],
  );
  return { modeloId: ativo.id, versao: ativo.versao, desativado: true };
}
