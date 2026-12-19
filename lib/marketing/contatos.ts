import { sqlMotivoExclusaoTriagem, sqlVinculoTriagem } from './auditoria-triagem.ts';
import { exigirContatoEditavel, vincularContatoNegociacao } from './conversao.ts';
import { z } from "zod";
import type { DbExecutor } from "../db/contracts.ts";
import { buscarClientesPorContatoExato, buscarClientesPorEmailExato, criarCliente } from "../clientes/repositories/cliente.repository.ts";
import { registrarPossivelDuplicidade } from "../clientes/repositories/duplicidade.repository.ts";
import { registrarEventoHistorico } from "../clientes/repositories/historico.repository.ts";
import { registrarAuditoria } from "../clientes/repositories/auditoria.repository.ts";
import { MarketingError, naoEncontrado } from "./erros.ts";
import {
  atribuicaoDesconhecida, atribuicaoVigente, classificarAtribuicoes, cortarAtribuicao, historicoAtribuicao, registrarSeAusente, sqlAtribuicaoInacessivel, sqlAtribuicaoOculta, sqlFiltroUnidadeOportunidade, type Atribuicao, type NovaAtribuicao,
} from "./atribuicao.ts";
import { campanhaPorCodigo, exigirUnidadeDaEmpresa } from "./campanhas.ts";
import { CANAIS_ATENDIMENTO, CODIGO_ORIGEM, exigirOrigemValida, type CanalAtendimento } from "./origens.ts";
import type { CapturaCampanha } from "./utm.ts";
import { registrarAutorizacaoDoFormulario, type ResultadoFormulario } from "./automacoes/preferencias.ts";
import { perdaSchema } from '../oportunidades/modelo.ts';
import { gravarPerda } from '../oportunidades/perda.ts';
import { herdarAcoesDoContato } from '../oportunidades/conversao.ts';
import { travarConfiguracaoAgenda } from '../agenda/trava-configuracao.ts';
import type { MOTIVOS_ARQUIVO } from '../oportunidades/triagem.ts';
import { ambienteDoDeploy } from '../oportunidades/ambiente.ts';
import { chegadasDoContato, type ChegadaDoContato } from '../whatsapp/atendimento/origem-chegada.ts';

export const ORIGEM_SITE = "SITE_PUBLICO";
export const STATUS_CONTATO = ["NOVO", "EM_ATENDIMENTO", "CONVERTIDO", "DESCARTADO", "ARQUIVADO", "ARQUIVADO_ATENDIMENTO", "SPAM", "DUPLICADO"] as const;
export type StatusContato = (typeof STATUS_CONTATO)[number];
export const STATUS_REMOVIDOS = ['ARQUIVADO', 'ARQUIVADO_ATENDIMENTO', 'SPAM', 'DUPLICADO'] as const;
const SQL_STATUS_REMOVIDOS = STATUS_REMOVIDOS.map(status => "'" + status + "'").join(',');
type MotivoArquivo = (typeof MOTIVOS_ARQUIVO)[number];
export type ReferenciaTriagemContato = { id: string; versao: string; esperada: string | null; versaoAcao?: string; promessa?: string };
export type EstadoTriagemContato = { referencia: ReferenciaTriagemContato; retorno: string | null };

const telefone = z.string().trim().transform((v) => v.replace(/\D/g, "")).pipe(z.string().regex(/^[0-9]{10,15}$/, "Informe o telefone com DDD."));
const email = z.string().trim().toLowerCase().max(254).email("E-mail inválido.");
const dataIso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Corpo do formulário público. `site` vem da URL; empresa e unidade, só do servidor. */
export const esquemaFormularioPublico = z.object({
  nome: z.string().trim().min(2, "Informe seu nome.").max(120),
  telefone: telefone.optional().or(z.literal("")),
  email: email.optional().or(z.literal("")),
  dataDesejada: dataIso.optional().or(z.literal("")),
  convidados: z.coerce.number().int().min(1).max(5000).optional().or(z.literal("")),
  mensagem: z.string().trim().max(1000).optional(),
  chave: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  /** Autorização explícita (caixa desmarcada por padrão) para mensagens do buffet pelo WhatsApp. */
  autorizaWhatsapp: z.boolean().optional(),
  /** Honeypot: campo invisível; preenchido = robô (resposta igual, nada gravado). */
  website: z.string().max(200).optional(),
  utm_source: z.string().max(120).optional(), utm_medium: z.string().max(120).optional(), utm_campaign: z.string().max(120).optional(),
  utm_content: z.string().max(120).optional(), utm_term: z.string().max(120).optional(), kc: z.string().max(120).optional(),
}).strict().refine((v) => Boolean(v.telefone) || Boolean(v.email), { message: "Informe telefone ou e-mail para retorno.", path: ["telefone"] });
export type FormularioPublico = z.infer<typeof esquemaFormularioPublico>;

export type SitePublicoEscopo = { siteId: string; empresaId: string; estabelecimentoId: string | null };

/**
 * Pedido de orçamento do site. Idempotente pela chave do formulário (repetição não duplica contato, cliente nem
 * atribuição). Reaproveita a deduplicação do CRM sem revelar nada a quem enviou:
 *   - exatamente 1 cliente ATIVO da empresa com o mesmo telefone/WhatsApp → reaproveita (nada do cadastro é alterado);
 *   - senão, exatamente 1 com o mesmo e-mail → reaproveita;
 *   - senão cria cliente novo; candidatos ambíguos viram "possível duplicidade" para a equipe revisar.
 * Origem: campanha só pelo `kc` válido da MESMA empresa (CAPTURADO); sem isso, DESCONHECIDA (UTM solta fica guardada
 * como informação). Cliente novo recebe a mesma como primeira origem; cliente existente mantém a sua.
 */
export async function capturarContatoPublico(
  tx: DbExecutor,
  site: SitePublicoEscopo,
  entrada: { nome: string; telefone: string | null; email: string | null; dataDesejada: string | null; convidados: number | null; mensagem: string | null; chave: string; autorizaWhatsapp?: boolean },
  captura: CapturaCampanha,
): Promise<{ contatoId: string; repetido: boolean }> {
  await travarTelefoneNoFunil(tx, site.empresaId, entrada.telefone);
  const inserido = await tx.query<{ id: string }>(
    `INSERT INTO marketing_contatos (empresa_id, estabelecimento_id, site_id, canal_atendimento, nome, telefone, email, data_desejada, convidados,
       mensagem, chave_idempotencia, vinculo_cliente)
     VALUES ($1::uuid, $2::uuid, $3::uuid, 'FORMULARIO_SITE', $4, $5, $6, $7::date, $8, $9, $10, 'SEM_CLIENTE')
     ON CONFLICT (empresa_id, chave_idempotencia) DO NOTHING
     RETURNING id::text`,
    [site.empresaId, site.estabelecimentoId, site.siteId, entrada.nome, entrada.telefone, entrada.email, entrada.dataDesejada,
      entrada.convidados, entrada.mensagem, entrada.chave],
  );
  if (inserido.rows.length === 0) {
    const existente = await tx.query<{ id: string }>(
      `SELECT id::text FROM marketing_contatos WHERE empresa_id = $1::uuid AND chave_idempotencia = $2`, [site.empresaId, entrada.chave]);
    return { contatoId: existente.rows[0].id, repetido: true };
  }
  const contatoId = inserido.rows[0].id;

  const campanha = captura.codigoCampanha ? await campanhaPorCodigo(tx, site.empresaId, captura.codigoCampanha) : null;
  const utm = { ...captura.utm };
  const atribuicaoBase: Omit<NovaAtribuicao, "alvoTipo" | "alvoId"> = campanha
    ? { origemCodigo: campanha.origemCodigo, canalAtendimento: "FORMULARIO_SITE", campanhaId: campanha.id, metodo: "CAPTURADO", utm, contatoId }
    : { ...atribuicaoDesconhecida("CONTATO", contatoId, "FORMULARIO_SITE", utm), contatoId };
  await registrarSeAusente(tx, site.empresaId, { ...atribuicaoBase, alvoTipo: "CONTATO", alvoId: contatoId });

  const { clienteId, novo } = await clienteDoContato(tx, site.empresaId, entrada);
  await tx.query(
    `UPDATE marketing_contatos SET cliente_id = $2::uuid, vinculo_cliente = $3, atualizado_em = clock_timestamp() WHERE id = $1::uuid`,
    [contatoId, clienteId, novo ? "NOVO" : "EXISTENTE_CONTATO"],
  );
  if (novo) {
    await registrarSeAusente(tx, site.empresaId, { ...atribuicaoBase, alvoTipo: "CLIENTE", alvoId: clienteId });
    await registrarAuditoria({
      clienteId, atorTipo: "SISTEMA", usuarioId: null, acao: "CLIENTE_CRIADO", entidadeTipo: "CLIENTE", entidadeId: clienteId,
      dadosDepois: { origem: ORIGEM_SITE, contatoMarketingId: contatoId }, origem: ORIGEM_SITE,
    }, tx);
  }
  // Consentimento (R1): vale só para o número INFORMADO no pedido. Se o cadastro vinculado não tem esse número (ex.:
  // reaproveitado pelo e-mail), fica PENDENTE para a equipe confirmar; nunca autoriza outro número do cadastro, nunca
  // altera o CRM e nunca desfaz descadastro (086 ausente = ignorado).
  const autorizacao: ResultadoFormulario | null = entrada.autorizaWhatsapp === true && entrada.telefone
    ? await registrarAutorizacaoDoFormulario(tx, site.empresaId, clienteId, contatoId, entrada.telefone) : null;
  await registrarEventoHistorico({
    clienteId, tipoEvento: "CONTATO_MARKETING_RECEBIDO", origem: ORIGEM_SITE, entidadeTipo: "MARKETING_CONTATO", entidadeId: contatoId,
    detalhe: "Pedido de orçamento recebido pelo site.", metadata: { canal: "FORMULARIO_SITE", campanhaId: campanha?.id ?? null, clienteNovo: novo, autorizacaoWhatsapp: autorizacao },
  }, tx);
  return { contatoId, repetido: false };
}

/** Telefone com e sem o DDI 55 (o CRM guarda dígitos como foram digitados): o mesmo número acha o mesmo cliente. */
/**
 * Trava consultiva do telefone no funil, por empresa (com e sem 55 caem na mesma), tomada antes de gravar um contato com
 * telefone. A MESMA chave da captura do Wall-e (lib/whatsapp/atendimento/walle/oportunidade.ts; paridade em teste): a
 * captura nunca decide "não há cartão aberto" enquanto o site ou o registro manual gravam um cartão do mesmo telefone.
 */
export function chaveTravaTelefone(empresaId: string, digitos: string) {
  return `funil-telefone|${empresaId}|${/^55\d{10,11}$/.test(digitos) ? digitos.slice(2) : digitos}`;
}
async function travarTelefoneNoFunil(tx: DbExecutor, empresaId: string, telefone: string | null | undefined) {
  if (!telefone) return;
  // Wall-e 1a r6 (P1-2): a empresa ANTES do telefone, como na captura do Wall-e e na exclusão a pedido (empresa → conversa →
  // telefone → cartões). Sem isto, o INSERT do cartão pediria a empresa (FK, KEY SHARE) segurando o telefone, enquanto a
  // exclusão segura a empresa (FOR UPDATE do Tenant Context) e espera o telefone: impasse. No registro manual a entrada
  // administrativa já tem a empresa travada; repetir a trava na mesma transação não espera.
  await tx.query('SELECT id FROM empresas WHERE id = $1::uuid FOR KEY SHARE', [empresaId]);
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [chaveTravaTelefone(empresaId, telefone)]);
}
export function variantesTelefone(digitos: string) {
  const v = new Set([digitos]);
  if (/^55\d{10,11}$/.test(digitos)) v.add(digitos.slice(2));
  if (/^\d{10,11}$/.test(digitos)) v.add(`55${digitos}`);
  return [...v];
}

async function clientesPorTelefone(tx: DbExecutor, empresaId: string, telefone: string) {
  const vistos = new Map<string, Awaited<ReturnType<typeof buscarClientesPorContatoExato>>[number]>();
  for (const v of variantesTelefone(telefone)) for (const c of await buscarClientesPorContatoExato(v, empresaId, tx)) if (c.status === "ATIVO") vistos.set(c.id, c);
  return [...vistos.values()];
}

export async function clienteDoContato(
  tx: DbExecutor, empresaId: string, entrada: { nome: string; telefone: string | null; email: string | null },
): Promise<{ clienteId: string; novo: boolean }> {
  const porTelefone = entrada.telefone ? await clientesPorTelefone(tx, empresaId, entrada.telefone) : [];
  if (porTelefone.length === 1) return { clienteId: porTelefone[0].id, novo: false };
  const porEmail = porTelefone.length === 0 && entrada.email
    ? (await buscarClientesPorEmailExato(entrada.email, empresaId, tx)).filter((c) => c.status === "ATIVO") : [];
  if (porEmail.length === 1) return { clienteId: porEmail[0].id, novo: false };
  const criado = await criarCliente({ empresaId, nomeCompleto: entrada.nome, telefone: entrada.telefone, whatsapp: entrada.telefone, email: entrada.email }, tx);
  const candidatos = [...porTelefone.map((c) => ({ id: c.id, motivo: "TELEFONE_IGUAL" })), ...porEmail.map((c) => ({ id: c.id, motivo: "EMAIL_IGUAL" }))].slice(0, 5);
  for (const candidato of candidatos) {
    await registrarPossivelDuplicidade({ clienteUmId: criado.id, clienteDoisId: candidato.id, motivos: [candidato.motivo] }, tx);
  }
  return { clienteId: criado.id, novo: true };
}

// ---------------------------------------------------------------------------------------------------------------
// Administração (tela Origens dos contatos).
// ---------------------------------------------------------------------------------------------------------------
export type ContatoLista = {
  id: string; nome: string; telefone: string | null; email: string | null; canal: CanalAtendimento; status: StatusContato;
  recebidoEm: string; dataDesejada: string | null; convidados: number | null; clienteId: string | null; clienteNome: string | null;
  vinculoCliente: string; fechamentoId: string | null; origemCodigo: string | null; metodo: string | null; campanhaId: string | null;
  campanhaNome: string | null; unidadeId: string | null;
  /** r5 (P2): cartão do Wall-e anonimizado a pedido do titular (132): só leitura na tela e no servidor. */
  anonimizado: boolean;
  motivoArquivo?: MotivoArquivo;
  triagem?: EstadoTriagemContato;
  versaoTriagem?: string;
};

/** r3 (P1): cartão do Wall-e de OUTRO ambiente (staging x production na mesma base) não aparece na lista nem no detalhe. */
const CORTE_AMBIENTE_WALLE = ' AND NOT EXISTS (SELECT 1 FROM whatsapp_atendimento_oportunidades wo WHERE wo.contato_id = k.id AND wo.ambiente IS DISTINCT FROM $9::text)';
const ANONIMIZADO_WALLE = 'EXISTS (SELECT 1 FROM whatsapp_atendimento_oportunidades wa WHERE wa.contato_id = k.id AND wa.anonimizado_em IS NOT NULL)';
/** Regra única pela ORIGEM (atribuicao.ts, sqlAtribuicaoOculta) sobre a atribuição vigente do cartão. */
const ocultaPelaOrigem = (ambiente: string | null, com132 = true) => `(a.id IS NOT NULL AND ${sqlAtribuicaoOculta('a.id', ambiente, 'TODOS', com132)})`;
/** Foco r2 (P1): só os motivos (b) outro ambiente e (c) procedência não comprovada, que a revisão de privacidade não abre. */
const inacessivelPelaOrigem = (ambiente: string | null, com132 = true) => `(a.id IS NOT NULL AND ${sqlAtribuicaoInacessivel('a.id', ambiente, com132)})`;
const sqlListaContatos = (corte: string, anonimizado = 'false', oculta = 'false', inacessivel = 'false', removidos = false, comVersao = false) => `SELECT k.id::text, k.nome, k.telefone, k.email, k.canal_atendimento, k.status, k.recebido_em::text, k.data_desejada::text, k.convidados,
            k.cliente_id::text, c.nome_completo AS cliente_nome, k.vinculo_cliente, k.fechamento_id::text, a.origem_codigo, a.metodo,
            a.campanha_id::text, cp.nome AS campanha_nome, k.estabelecimento_id::text, ${anonimizado} AS anonimizado,
            ${oculta} AS atribuicao_oculta, ${inacessivel} AS atribuicao_inacessivel
            ${comVersao ? ', k.xmin::text AS versao_triagem' : ''}
            ${removidos ? ', (' + sqlMotivoExclusaoTriagem('k') + ') AS motivo_triagem' : ''}
       FROM marketing_contatos k
       LEFT JOIN clientes c ON c.id = k.cliente_id AND c.empresa_id = k.empresa_id
       LEFT JOIN marketing_atribuicoes a ON a.empresa_id = k.empresa_id AND a.alvo_tipo = 'CONTATO' AND a.alvo_id = k.id AND a.vigente
       LEFT JOIN marketing_campanhas cp ON cp.id = a.campanha_id AND cp.empresa_id = k.empresa_id
       LEFT JOIN fechamentos f ON f.id = k.fechamento_id AND f.empresa_id = k.empresa_id
      WHERE k.empresa_id = $1::uuid
        AND ($2::date IS NULL OR k.recebido_em >= ($2::date::timestamp AT TIME ZONE 'America/Sao_Paulo'))
        AND ($3::date IS NULL OR k.recebido_em < (($3::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo'))
        AND ($4::text IS NULL OR k.status = $4)
        -- Filtro pela unidade EFETIVA da oportunidade (a da negociação vinculada; sem ela, ou sem unidade, a do contato),
        -- a mesma do painel de Marketing e da conversão por campanha. A coluna exibida continua a unidade do próprio contato.
        AND ${sqlFiltroUnidadeOportunidade('$5')}
        AND ($6::uuid IS NULL OR (a.campanha_id = $6::uuid AND NOT ${anonimizado} AND NOT ${oculta}))
        AND ($8::uuid IS NULL OR k.id = $8::uuid)${corte}
      ORDER BY ${removidos ? 'k.atualizado_em' : 'k.recebido_em'} DESC, k.id
      LIMIT $7`;
export async function listarContatos(
  tx: DbExecutor, empresaId: string,
  filtros: { id?: string | null; de?: string | null; ate?: string | null; status?: StatusContato | null; unidadeId?: string | null; campanhaId?: string | null; limite?: number;
    visao?: 'ativos' | 'removidos'; originalDe?: string; comVersao?: boolean;
    /** Só o detalhe da Gestão em revisão (sessão no servidor); a rota da lista nunca passa. */ revisarPrivacidade?: boolean },
  ambiente: string | null = ambienteDoDeploy(),
): Promise<ContatoLista[]> {
  // r8 (P1): no cartão anonimizado, o nome da campanha é texto livre da equipe e pode citar o titular ("Indicação de
  // Marta — festa do Rui"): sai da lista e do detalhe com o id (que levaria ao nome), e o filtro por campanha não devolve
  // o anonimizado. Só a Gestão em revisão (detalhe) recebe os dois.
  const com132 = !!(await tx.query<{ ok: boolean }>("SELECT to_regclass('public.whatsapp_atendimento_oportunidades') IS NOT NULL AS ok")).rows[0]?.ok;
  const removidos = filtros.visao === 'removidos';
  const corteVisao = filtros.visao ? ` AND k.status ${removidos ? 'IN' : 'NOT IN'} (${SQL_STATUS_REMOVIDOS})` : '';
  const parametroOrigem = com132 ? '$10' : '$9';
  const corteOriginal = filtros.originalDe ? ` AND k.id <> ${parametroOrigem}::uuid
    AND k.fechamento_id IS NULL AND k.status IN ('NOVO','EM_ATENDIMENTO')
    ${com132 ? ` AND NOT ${ANONIMIZADO_WALLE}` : ''}
    AND EXISTS (SELECT 1 FROM marketing_contatos alvo
      WHERE alvo.id=${parametroOrigem}::uuid AND alvo.empresa_id=k.empresa_id
        AND alvo.estabelecimento_id IS NOT DISTINCT FROM k.estabelecimento_id
        AND ((NULLIF(alvo.telefone,'')=k.telefone) OR (NULLIF(alvo.email,'')=k.email)))` : '';
  const r = await tx.query<{
    id: string; nome: string; telefone: string | null; email: string | null; canal_atendimento: CanalAtendimento; status: StatusContato; recebido_em: string;
    data_desejada: string | null; convidados: number | null; cliente_id: string | null; cliente_nome: string | null; vinculo_cliente: string;
    fechamento_id: string | null; origem_codigo: string | null; metodo: string | null; campanha_id: string | null; campanha_nome: string | null;
    estabelecimento_id: string | null; versao_triagem?: string; motivo_triagem?: MotivoArquivo | 'SPAM' | 'DUPLICADO' | null; anonimizado: boolean; atribuicao_oculta: boolean; atribuicao_inacessivel: boolean;
  }>(
    // Focal r3 (P1): sem a 132, a cadeia sem origem comprovada (c) continua cortada; só os cartões (a, b) não existem.
    com132 ? sqlListaContatos(CORTE_AMBIENTE_WALLE + corteVisao + corteOriginal, ANONIMIZADO_WALLE, ocultaPelaOrigem(ambiente), inacessivelPelaOrigem(ambiente), removidos, filtros.comVersao)
      : sqlListaContatos(corteVisao + corteOriginal, 'false', ocultaPelaOrigem(ambiente, false), inacessivelPelaOrigem(ambiente, false), removidos, filtros.comVersao),
    [empresaId, filtros.de ?? null, filtros.ate ?? null, filtros.status ?? null, filtros.unidadeId ?? null, filtros.campanhaId ?? null,
      Math.min(Math.max(filtros.limite ?? 200, 1), 500), filtros.id ?? null, ...(com132 ? [ambiente] : []), ...(filtros.originalDe ? [filtros.originalDe] : [])],
  );
  return r.rows.map((l) => {
    // Foco r2 (P1): a revisão abre só o motivo (a); origem de outro ambiente ou não comprovada fica cortada para todos.
    const cortarCampanha = l.atribuicao_inacessivel === true || ((l.anonimizado === true || l.atribuicao_oculta === true) && filtros.revisarPrivacidade !== true);
    return {
      id: l.id, nome: l.nome, telefone: l.telefone, email: l.email, canal: l.canal_atendimento, status: l.status, recebidoEm: l.recebido_em,
      dataDesejada: l.data_desejada, convidados: l.convidados, clienteId: l.cliente_id, clienteNome: l.cliente_nome, vinculoCliente: l.vinculo_cliente,
      fechamentoId: l.fechamento_id, origemCodigo: l.origem_codigo, metodo: l.metodo,
      campanhaId: cortarCampanha ? null : l.campanha_id, campanhaNome: cortarCampanha ? null : l.campanha_nome,
      unidadeId: l.estabelecimento_id, anonimizado: l.anonimizado === true,
      ...(l.versao_triagem ? { versaoTriagem: l.versao_triagem } : {}),
      ...(l.motivo_triagem && l.motivo_triagem !== 'SPAM' && l.motivo_triagem !== 'DUPLICADO' && l.anonimizado !== true ? { motivoArquivo: l.motivo_triagem } : {}),
    };
  });
}

/** Dados de confirmação da triagem 159, somente para contatos já visíveis e usuários que podem editar. */
export async function carregarTriagemContatos(tx: DbExecutor, empresa: string, contatos: ContatoLista[],
  lerSinais: (ids: string[]) => Promise<{id: string; promessa: string | null; retorno: string | null}[]>,
): Promise<ContatoLista[]> {
  const elegiveis = contatos.filter(c => !c.anonimizado && !c.fechamentoId &&
    ['NOVO', 'EM_ATENDIMENTO', ...STATUS_REMOVIDOS].includes(c.status));
  const { rows } = elegiveis.length ? await tx.query<{id: string; status: StatusContato; versao: string; esperada: string | null; versao_acao: string | null; data: string | null}>(
    `SELECT k.id::text, k.status, k.xmin::text AS versao, p.id::text AS esperada, p.xmin::text AS versao_acao, p.data::text
     FROM marketing_contatos k
     LEFT JOIN oportunidades_acoes p ON p.empresa_id=k.empresa_id AND p.contato_id=k.id AND p.encerrada_em IS NULL
     WHERE k.empresa_id=$1::uuid AND k.id=ANY($2::uuid[]) AND k.fechamento_id IS NULL`,
    [empresa, elegiveis.map(c => c.id)],
  ) : { rows: [] };
  const ativos = rows.filter(c => c.status === 'NOVO' || c.status === 'EM_ATENDIMENTO').map(c => c.id);
  const sinais = ativos.length ? await lerSinais(ativos) : [];
  const porId = new Map(rows.map(c => [c.id, c]));
  const retornos = new Map(sinais.map(s => [s.id, s]));
  return contatos.map(({versaoTriagem, ...c}) => {
    const linha = porId.get(c.id);
    if (!linha || linha.versao !== versaoTriagem || linha.status !== c.status) return c;
    const sinal = retornos.get(c.id);
    return { ...c, triagem: {
      referencia: {
        id: c.id, versao: linha.versao, esperada: linha.esperada,
        ...(linha.versao_acao ? { versaoAcao: linha.versao_acao } : {}),
        ...(sinal?.promessa ? { promessa: sinal.promessa } : {}),
      },
      retorno: sinal?.retorno ?? linha.data,
    } };
  });
}

/** Registro da equipe que a anonimização não apaga (atribuição append-only, histórico do cliente) e que pode citar o titular. */
export type RegistroParaRevisar = { tipo: 'ATRIBUICAO' | 'HISTORICO' | 'TRIAGEM'; id: string; quando: string; rotulo: string; texto: string | null; por: string | null };

export type DetalheContato = ContatoLista & {
  mensagem: string | null;
  atribuicoes: Atribuicao[];
  origemCliente: Atribuicao | null;
  /** 162: anúncio ou clique no site comprovado nas mensagens desta conversa. Informativo: quem decide a origem é a atribuição. */
  chegadas: ChegadaDoContato[];
  fechamentosDoCliente: Array<{ id: string; dataEvento: string; status: string; origemDefinida: boolean; vinculadoAOutroContato: boolean }>;
  /** r5 (P2): só no cartão anonimizado — os mesmos registros que levam a exclusão a pôr o cartão em `revisar`. */
  registrosParaRevisar: RegistroParaRevisar[];
};

/**
 * r5 (P2): o que motivou o "revisar" da exclusão a pedido (os mesmos critérios de anonimizarOportunidadesDaConversa):
 * atribuição do cartão com texto da equipe (detalhe, motivo, UTM ou campanha, com o nome da campanha no texto: r8/r9) ou
 * que o liga a outro alvo, e evento do histórico do cliente
 * que cita o cartão. Só da empresa (atribuição pela empresa; histórico pelo cliente da empresa); o ambiente já foi conferido
 * pelo detalhe. Rótulos fixos; o texto livre vem como está, para a equipe conferir se cita o titular.
 */
async function registrosParaRevisar(tx: DbExecutor, empresaId: string, contatoId: string, ambiente: string | null = ambienteDoDeploy()): Promise<RegistroParaRevisar[]> {
  const r = await tx.query<RegistroParaRevisar>(
    `SELECT 'ATRIBUICAO' AS tipo, a.id::text AS id, a.registrado_em::text AS quando,
            'Origem ' || a.origem_codigo || CASE a.alvo_tipo WHEN 'CONTATO' THEN ' deste contato' WHEN 'CLIENTE' THEN ' do cliente' WHEN 'FECHAMENTO' THEN ' da negociação' ELSE ' de outro registro' END AS rotulo,
            -- Foco r2 (P1): atribuição de origem em outro ambiente ou não comprovada não devolve texto nem à revisão.
            CASE WHEN ${sqlAtribuicaoInacessivel('a.id', ambiente)} THEN NULL
                 ELSE NULLIF(concat_ws(' · ', a.detalhe, a.motivo, 'Campanha ' || cp.nome, 'UTM ' || NULLIF(COALESCE(a.utm, '{}'::jsonb), '{}'::jsonb)::text), '') END AS texto, u.nome AS por
       FROM marketing_atribuicoes a LEFT JOIN usuarios_administrativos u ON u.id = a.registrado_por
       LEFT JOIN marketing_campanhas cp ON cp.id = a.campanha_id AND cp.empresa_id = a.empresa_id
      WHERE a.empresa_id = $1::uuid AND (a.contato_id = $2::uuid OR (a.alvo_tipo = 'CONTATO' AND a.alvo_id = $2::uuid))
        AND (a.detalhe IS NOT NULL OR a.motivo IS NOT NULL OR COALESCE(a.utm, '{}'::jsonb) <> '{}'::jsonb OR a.campanha_id IS NOT NULL OR a.alvo_tipo <> 'CONTATO')
     UNION ALL
     SELECT 'HISTORICO', h.id::text, h.criado_em::text, 'Histórico do cliente: ' || h.tipo_evento, h.detalhe, u.nome
       FROM eventos_historico_cliente h JOIN clientes cl ON cl.id = h.cliente_id AND cl.empresa_id = $1::uuid
       LEFT JOIN usuarios_administrativos u ON u.id = h.usuario_id
      WHERE h.entidade_tipo = 'MARKETING_CONTATO' AND h.entidade_id = $2::uuid
     UNION ALL
     SELECT 'TRIAGEM', au.id::text, au.criado_em::text, 'Vínculo na auditoria de triagem', NULL::text, NULL::text
       FROM auditoria au WHERE ${sqlVinculoTriagem('$1::uuid','$2::uuid')}
     ORDER BY 3, 2`,
    [empresaId, contatoId],
  );
  return r.rows;
}

/**
 * r6 (P1-3): `revisarPrivacidade` vem da sessão no servidor (papel da Gestão, o mesmo que revisa a Privacidade do
 * atendimento); quem só vê Marketing recebe a lista vazia. Padrão fechado: sem a opção, nada.
 * r7 (P1-A): o mesmo corte vale para o histórico de atribuições do cartão anonimizado: sem a opção, cada atribuição sai
 * sem os textos livres da equipe (motivo, detalhe e UTM); ficam origem, canal, método e datas, que não identificam.
 * r8 (P1): também sem a campanha (id e nome), no cartão e em cada atribuição; a Gestão em revisão recebe tudo.
 */
export async function detalheContato(tx: DbExecutor, empresaId: string, contatoId: string, opcoes: { revisarPrivacidade?: boolean } = {}): Promise<DetalheContato> {
  const base = (await listarContatosPorId(tx, empresaId, contatoId, opcoes.revisarPrivacidade === true));
  if (!base) naoEncontrado("Contato não encontrado nesta empresa.");
  const mensagem = await tx.query<{ mensagem: string | null }>(`SELECT mensagem FROM marketing_contatos WHERE id = $1::uuid AND empresa_id = $2::uuid`, [contatoId, empresaId]);
  const revisar = base.anonimizado && opcoes.revisarPrivacidade === true;
  const historico = await historicoAtribuicao(tx, empresaId, "CONTATO", contatoId);
  // Rodada 5 (P1): a visibilidade de CADA atribuição mostrada (histórico do cartão e origem do cliente) é decidida pela
  // ORIGEM, pela regra única (sqlAtribuicaoOculta): o detalhe de um cartão comum de um cliente cuja origem veio de um
  // cartão anonimizado não devolve a campanha nem os textos daquele cartão. Só a Gestão em revisão recebe tudo.
  const vigenteCliente = base.clienteId ? await atribuicaoVigente(tx, empresaId, "CLIENTE", base.clienteId) : null;
  const { ocultas, inacessiveis } = await classificarAtribuicoes(tx, empresaId, [...historico.map((a) => a.id), ...(vigenteCliente ? [vigenteCliente.id] : [])]);
  // Foco r2 (P1): a revisão de privacidade abre só o motivo (a), cartão anonimizado do ambiente atual; origem em cartão de
  // outro ambiente (b) e procedência não comprovada (c) saem cortadas para todos, inclusive para a Gestão em revisão.
  const cortar = (a: Atribuicao) => (inacessiveis.has(a.id) || (base.anonimizado && !revisar) || (ocultas.has(a.id) && opcoes.revisarPrivacidade !== true) ? cortarAtribuicao(a) : a);
  const atribuicoes = historico.map(cortar);
  // Conversão por campanha (rodada 2, revisão adversarial da classe 1): a origem herdada do CLIENTE leva os mesmos textos
  // livres e a campanha; no cartão anonimizado sem revisão sai com o mesmo corte das atribuições do contato.
  const origemCliente = vigenteCliente ? cortar(vigenteCliente) : null;
  const fechamentos = base.clienteId ? (await tx.query<{ id: string; data_evento: string; status: string; origem_definida: boolean; outro: boolean }>(
    `SELECT f.id::text, f.data_evento::text, f.status,
            EXISTS (SELECT 1 FROM marketing_atribuicoes a WHERE a.empresa_id = f.empresa_id AND a.alvo_tipo = 'FECHAMENTO' AND a.alvo_id = f.id AND a.vigente) AS origem_definida,
            EXISTS (SELECT 1 FROM marketing_contatos k WHERE k.fechamento_id = f.id AND k.id <> $3::uuid) AS outro
       FROM fechamentos f WHERE f.empresa_id = $1::uuid AND f.cliente_id = $2::uuid
      ORDER BY f.data_evento DESC, f.id LIMIT 50`,
    [empresaId, base.clienteId, contatoId],
  )).rows : [];
  return {
    ...base, mensagem: mensagem.rows[0]?.mensagem ?? null, atribuicoes, origemCliente,
    chegadas: base.anonimizado ? [] : await chegadasDoContato(tx, empresaId, ambienteDoDeploy(), contatoId),
    fechamentosDoCliente: fechamentos.map((f) => ({ id: f.id, dataEvento: f.data_evento, status: f.status, origemDefinida: f.origem_definida, vinculadoAOutroContato: f.outro })),
    registrosParaRevisar: revisar ? await registrosParaRevisar(tx, empresaId, contatoId) : [],
  };
}

async function listarContatosPorId(tx: DbExecutor, empresaId: string, contatoId: string, revisarPrivacidade = false) {
  return (await listarContatos(tx, empresaId, { id: contatoId, limite: 1, revisarPrivacidade }))[0] ?? null;
}

export const esquemaAcaoContato = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("preparar-negociacao"), id: z.string().uuid() }).strict(),
  z.object({
    acao: z.literal("registrar"),
    nome: z.string().trim().min(2).max(120),
    telefone: telefone.nullable().optional(),
    email: email.nullable().optional(),
    canal: z.enum(CANAIS_ATENDIMENTO),
    origemCodigo: z.string().regex(CODIGO_ORIGEM).nullable().optional(),
    campanhaId: z.string().uuid().nullable().optional(),
    detalhe: z.string().trim().max(200).nullable().optional(),
    dataDesejada: dataIso.nullable().optional(),
    convidados: z.number().int().min(1).max(5000).nullable().optional(),
    mensagem: z.string().trim().max(1000).nullable().optional(),
    clienteId: z.string().uuid().nullable().optional(),
    unidadeId: z.string().uuid().nullable().optional(),
    chave: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  }).strict(),
  z.object({ acao: z.literal("status"), id: z.string().uuid(), status: z.enum(["NOVO", "EM_ATENDIMENTO", "DESCARTADO"]), perda: perdaSchema.optional() }).strict(),
  z.object({ acao: z.literal("vincular-cliente"), id: z.string().uuid(), clienteId: z.string().uuid() }).strict(),
  z.object({ acao: z.literal("vincular-negociacao"), id: z.string().uuid(), fechamentoId: z.string().uuid() }).strict(),
]);
export type AcaoContato = z.infer<typeof esquemaAcaoContato>;

export async function executarAcaoContato(
  tx: DbExecutor, empresaId: string, usuarioId: string | null, acao: AcaoContato,
  // Contexto interno do chamador, nunca aceito no corpo da API de ações manuais.
  contexto: { origemVinculo?: 'CRM_INTERNO' | 'FECHAMENTO_PUBLICO' } = {},
) {
  if (acao.acao === "registrar") {
    if (!acao.telefone && !acao.email) throw new MarketingError("MARKETING_CONTATO_SEM_MEIO", "Informe telefone ou e-mail.", 400);
    const unidade = await exigirUnidadeDaEmpresa(tx, empresaId, acao.unidadeId);
    if (acao.clienteId) await exigirClienteAtivo(tx, empresaId, acao.clienteId);
    if (acao.origemCodigo) await exigirOrigemValida(tx, empresaId, acao.origemCodigo);
    const campanha = acao.campanhaId ? await tx.query<{ id: string }>(
      `SELECT id::text FROM marketing_campanhas WHERE id = $1::uuid AND empresa_id = $2::uuid`, [acao.campanhaId, empresaId]) : null;
    if (campanha && campanha.rows.length !== 1) throw new MarketingError("MARKETING_CAMPANHA_INVALIDA", "Campanha não encontrada nesta empresa.", 404);
    await travarTelefoneNoFunil(tx, empresaId, acao.telefone);
    const r = await tx.query<{ id: string }>(
      `INSERT INTO marketing_contatos (empresa_id, estabelecimento_id, cliente_id, canal_atendimento, nome, telefone, email, data_desejada, convidados,
         mensagem, chave_idempotencia, vinculo_cliente, status, atualizado_por)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8::date, $9, $10, $11, $12, 'EM_ATENDIMENTO', $13::uuid)
       ON CONFLICT (empresa_id, chave_idempotencia) DO NOTHING
       RETURNING id::text`,
      [empresaId, unidade, acao.clienteId ?? null, acao.canal, acao.nome, acao.telefone ?? null, acao.email ?? null, acao.dataDesejada ?? null,
        acao.convidados ?? null, acao.mensagem || null, acao.chave, acao.clienteId ? "MANUAL" : "SEM_CLIENTE", usuarioId],
    );
    if (r.rows.length === 0) {
      const existente = await tx.query<{ id: string }>(`SELECT id::text FROM marketing_contatos WHERE empresa_id = $1::uuid AND chave_idempotencia = $2`, [empresaId, acao.chave]);
      return { id: existente.rows[0].id, repetido: true };
    }
    const id = r.rows[0].id;
    await registrarSeAusente(tx, empresaId, acao.origemCodigo
      ? { alvoTipo: "CONTATO", alvoId: id, origemCodigo: acao.origemCodigo, canalAtendimento: acao.canal, campanhaId: acao.campanhaId ?? null,
        metodo: "INFORMADO", detalhe: acao.detalhe || null, contatoId: id, registradoPor: usuarioId }
      : { ...atribuicaoDesconhecida("CONTATO", id, acao.canal), contatoId: id, registradoPor: usuarioId });
    if (acao.clienteId) {
      await registrarEventoHistorico({
        clienteId: acao.clienteId, tipoEvento: "CONTATO_MARKETING_REGISTRADO", origem: "CRM_INTERNO", entidadeTipo: "MARKETING_CONTATO", entidadeId: id,
        usuarioId, metadata: { canal: acao.canal },
      }, tx);
    }
    return { id, repetido: false };
  }
  // O vínculo manual a uma negociação herda o responsável do próximo passo em fechamentos: a 114 exige a configuração
  // da agenda travada antes de qualquer linha (a entrada administrativa já tem a empresa em FOR UPDATE).
  if (acao.acao === 'vincular-negociacao') await travarConfiguracaoAgenda(tx, empresaId, { modo: 'COMPARTILHADA', linha: 'JA_TRAVADA' });
  const atual = await tx.query<{ status: StatusContato; cliente_id: string | null; fechamento_id: string | null }>(
    `SELECT status, cliente_id::text, fechamento_id::text FROM marketing_contatos WHERE id = $1::uuid AND empresa_id = $2::uuid FOR UPDATE`,
    [acao.id, empresaId],
  );
  const contato = atual.rows[0];
  if (!contato) naoEncontrado("Contato não encontrado nesta empresa.");
  // r7 (P1-B): cartão do Wall-e de outro ambiente = 404, como no detalhe.
  // r5 (P2): cartão do Wall-e anonimizado a pedido do titular é só leitura. Vincular cliente ou negociação, abrir negociação
  // (que criaria cliente com os dados neutros) ou mudar a situação voltaria a ligá-lo a alguém, e a próxima exclusão (que só
  // alcança vínculos ainda não anonimizados) não o limparia de novo. Sem a 132, não há cartão anonimizado.
  await exigirContatoEditavel(tx, acao.id);
  if (["ARQUIVADO","ARQUIVADO_ATENDIMENTO","SPAM","DUPLICADO"].includes(contato.status)) throw new MarketingError("CONTATO_ARQUIVADO","Restaure o contato em Oportunidades antes de editar.",409);
  if (acao.acao === "status") {
    if (contato.status === "CONVERTIDO") throw new MarketingError("MARKETING_CONTATO_CONVERTIDO", "Contato já vinculado a uma negociação.", 409);
    if (contato.status === 'DESCARTADO') throw new MarketingError('CONTATO_ENCERRADO','Este contato já foi encerrado.',409);
    if (acao.status === 'DESCARTADO') {
      const perda=perdaSchema.parse(acao.perda);
      // Perda é sempre registrada por uma pessoa (a conversão automática, sem usuário, nunca descarta).
      if (!usuarioId) throw new MarketingError('MARKETING_PERDA_SEM_USUARIO','Registre a perda com um usuário identificado.',403);
      if (contato.fechamento_id)
        throw new MarketingError('CONTATO_COM_NEGOCIACAO','Registre a perda na negociação deste cliente.',409);
      let clienteId=contato.cliente_id;
      if (!clienteId) {
        const dados=(await tx.query<{nome:string;telefone:string|null;email:string|null}>('SELECT nome,telefone,email FROM marketing_contatos WHERE empresa_id=$1::uuid AND id=$2::uuid',[empresaId,acao.id])).rows[0];
        clienteId=(await clienteDoContato(tx,empresaId,dados)).clienteId;
        await tx.query("UPDATE marketing_contatos SET cliente_id=$3::uuid,vinculo_cliente='MANUAL' WHERE empresa_id=$1::uuid AND id=$2::uuid",[empresaId,acao.id,clienteId]);
      }
      await tx.query("UPDATE marketing_contatos SET status='DESCARTADO',atualizado_por=$3::uuid WHERE empresa_id=$1::uuid AND id=$2::uuid",[empresaId,acao.id,usuarioId]);
      await gravarPerda(tx,empresaId,usuarioId,{tipo:'CONTATO',id:acao.id},clienteId,perda);
      return {id:acao.id};
    }
    await tx.query(`UPDATE marketing_contatos SET status = $2, atualizado_por = $3::uuid, atualizado_em = clock_timestamp() WHERE id = $1::uuid`,
      [acao.id, acao.status, usuarioId]);
    return { id: acao.id };
  }
  if (acao.acao === "vincular-cliente") {
    if (contato.fechamento_id) throw new MarketingError("MARKETING_CONTATO_CONVERTIDO", "Contato já vinculado a uma negociação; o cliente não muda.", 409);
    await exigirClienteAtivo(tx, empresaId, acao.clienteId);
    await tx.query(
      `UPDATE marketing_contatos SET cliente_id = $2::uuid, vinculo_cliente = 'MANUAL', atualizado_por = $3::uuid, atualizado_em = clock_timestamp() WHERE id = $1::uuid`,
      [acao.id, acao.clienteId, usuarioId],
    );
    await registrarEventoHistorico({
      clienteId: acao.clienteId, tipoEvento: "CONTATO_MARKETING_VINCULADO", origem: "CRM_INTERNO", entidadeTipo: "MARKETING_CONTATO", entidadeId: acao.id, usuarioId,
    }, tx);
    return { id: acao.id };
  }
  if (acao.acao === 'preparar-negociacao') {
    if (contato.status === 'DESCARTADO') throw new MarketingError('MARKETING_CONTATO_DESCARTADO','Este pedido foi descartado.',409);
    if (contato.cliente_id) return {id: acao.id, clienteId: contato.cliente_id};
    const dados = (await tx.query<{nome:string;telefone:string|null;email:string|null}>(
      'SELECT nome,telefone,email FROM marketing_contatos WHERE id=$1::uuid AND empresa_id=$2::uuid',[acao.id,empresaId])).rows[0];
    const {clienteId,novo} = await clienteDoContato(tx,empresaId,dados);
    await tx.query("UPDATE marketing_contatos SET cliente_id=$2::uuid,vinculo_cliente='MANUAL',atualizado_por=$3::uuid,atualizado_em=clock_timestamp() WHERE id=$1::uuid AND empresa_id=$4::uuid",[acao.id,clienteId,usuarioId,empresaId]);
    const origem = await atribuicaoVigente(tx,empresaId,'CONTATO',acao.id);
    if(novo && origem) await registrarSeAusente(tx,empresaId,{...origem,alvoTipo:'CLIENTE',alvoId:clienteId,registradoPor:usuarioId});
    await registrarEventoHistorico({clienteId,tipoEvento:'CONTATO_MARKETING_VINCULADO',origem:'CRM_INTERNO',entidadeTipo:'MARKETING_CONTATO',entidadeId:acao.id,usuarioId},tx);
    return {id:acao.id,clienteId};
  }
  // vincular-negociacao: implementação única em ./conversao.ts (herança idempotente) + próxima ação do Funil.
  const resultado = await vincularContatoNegociacao(tx,empresaId,usuarioId,acao,{origemVinculo:contexto.origemVinculo});
  await herdarAcoesDoContato(tx,acao.fechamentoId);
  return { id: resultado.id, origemNegociacaoExistente: resultado.origemNegociacaoExistente };
}

async function exigirClienteAtivo(tx: DbExecutor, empresaId: string, clienteId: string) {
  const r = await tx.query<{ ok: boolean }>(`SELECT true AS ok FROM clientes WHERE id = $1::uuid AND empresa_id = $2::uuid AND status = 'ATIVO'`, [clienteId, empresaId]);
  if (r.rows.length !== 1) throw new MarketingError("MARKETING_NAO_ENCONTRADO", "Cliente não encontrado nesta empresa.", 404);
}
