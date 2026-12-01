// Comprovante do sinal enviado pela família, com conferência pela Gestão (plano r3.1, migration 145).
// O arquivo nunca é interpretado: só os primeiros bytes decidem o tipo, e a Gestão o recebe como anexo.
// A confirmação do sinal continua em confirmacao.ts, sem mudança.
import { createHash } from 'node:crypto';
import type { DbExecutor } from '../db/contracts.ts';
import { travarConfiguracaoAgenda } from '../agenda/trava-configuracao.ts';
import { PacoteAdminError } from '../comercial/pacotes-admin.ts';
import { exigirGestaoNoTenant, type TenantComprovado } from '../saas/provar-tenant.ts';
import { exigirSessaoMeuPedido, travarContatoDaSessao, type SessaoMeuPedido } from './acesso-pedido.ts';
import { lerPedidosDoTitular } from './meu-pedido.ts';

export const TETO_ARQUIVO = 10_485_760;
export const FOLGA_ENVELOPE = 65_536;
export const TETO_CORPO = TETO_ARQUIVO + FOLGA_ENVELOPE;
export const LIMITE_ENVIOS_POR_ACEITE = 5;
export const FRASE_RECEBIDO = 'Comprovante recebido. O buffet confere no extrato e confirma o sinal.';
export const FRASE_SINAL_JA_CONFERIDO = 'O buffet já conferiu um pagamento desta oferta. Fale com o buffet.';
export const FRASE_ALERTA = 'Confira no extrato do banco antes de confirmar';

export type TipoComprovante = 'application/pdf' | 'image/jpeg' | 'image/png';
export type EnvioComprovante = { arquivo: Buffer; tipo: TipoComprovante; aceiteSequencia: number; chave: string };

/** Chave de liga e desliga (§3.4). Só a família e o worker dependem dela; a Gestão depende só da tabela. */
export function comprovanteLigado(env: Record<string, string | undefined> = process.env) {
  return env.PRE_RESERVA_COMPROVANTE === 'on';
}

const recusar = (codigo: string, mensagem: string, status: number): never => {
  throw new PacoteAdminError(codigo, mensagem, status);
};
const grande = () => recusar('ARQUIVO_GRANDE', 'O arquivo passa de 10 MB. Envie uma foto ou PDF menor.', 413);
const invalido = () => recusar('DADOS_INVALIDOS', 'Confira o arquivo enviado.', 400);

/** Lê o corpo inteiro com teto real: Content-Length acima do teto recusa antes de ler; sem ele, a soma em fluxo corta. */
export async function lerCorpoComTeto(request: Request, teto = TETO_CORPO): Promise<Uint8Array> {
  const declarado = request.headers.get('content-length');
  if (declarado !== null) {
    if (!/^\d{1,15}$/.test(declarado.trim())) invalido();
    if (Number(declarado) > teto) grande();
  }
  if (!request.body) invalido();
  const leitor = request.body!.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    total += value.byteLength;
    if (total > teto) {
      await leitor.cancel().catch(() => undefined);
      grande();
    }
    partes.push(value);
  }
  const corpo = new Uint8Array(total);
  let posicao = 0;
  for (const parte of partes) { corpo.set(parte, posicao); posicao += parte.byteLength; }
  return corpo;
}

/** Tipo só pelos primeiros bytes (§3.2). */
export function tipoPelosPrimeirosBytes(bytes: Uint8Array): TipoComprovante | null {
  const comeca = (assinatura: number[]) => bytes.length >= assinatura.length && assinatura.every((b, i) => bytes[i] === b);
  if (comeca([0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf';
  if (comeca([0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (comeca([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  return null;
}

const CAMPOS = ['aceiteSequencia', 'arquivo', 'chaveIdempotencia'];

/** Multipart com exatamente três campos, depois do teto do corpo e antes de qualquer transação. */
export async function lerFormularioComprovante(request: Request): Promise<EnvioComprovante> {
  const tipoCorpo = request.headers.get('content-type') ?? '';
  if (!/^multipart\/form-data;/i.test(tipoCorpo)) invalido();
  const corpo = await lerCorpoComTeto(request);
  let formulario: FormData;
  try {
    formulario = await new Request('http://comprovante.local/', {
      method: 'POST', headers: { 'content-type': tipoCorpo }, body: corpo.buffer as ArrayBuffer,
    }).formData();
  } catch {
    return invalido();
  }
  const entradas = [...formulario.entries()];
  const nomes = entradas.map(([nome]) => nome).sort();
  if (nomes.length !== CAMPOS.length || nomes.some((nome, i) => nome !== CAMPOS[i])) invalido();
  const arquivo = formulario.get('arquivo');
  const sequencia = formulario.get('aceiteSequencia');
  const chave = formulario.get('chaveIdempotencia');
  if (!(arquivo instanceof Blob) || typeof sequencia !== 'string' || typeof chave !== 'string') return invalido();
  if (!/^[1-9]\d{0,8}$/.test(sequencia) || !/^[\x21-\x7e]{16,64}$/.test(chave)) invalido();
  if (arquivo.size > TETO_ARQUIVO) grande();
  if (arquivo.size === 0) invalido();
  const bytes = Buffer.from(await arquivo.arrayBuffer());
  const tipo = tipoPelosPrimeirosBytes(bytes);
  if (!tipo) recusar('TIPO_NAO_ACEITO', 'Envie o comprovante em PDF, JPG ou PNG.', 415);
  return { arquivo: bytes, tipo: tipo!, aceiteSequencia: Number(sequencia), chave };
}

const sha256 = (dados: Buffer | string) => createHash('sha256').update(dados).digest('hex');

export async function tabelaComprovantesInstalada(tx: DbExecutor) {
  const { rows: [r] } = await tx.query<{ instalada: boolean }>(
    `SELECT to_regclass('public.pre_reserva_comprovantes') IS NOT NULL AS instalada`);
  return r?.instalada === true;
}

/** Mesma regra de sinaisConferidos (meu-pedido.ts): só VALOR_DIVERGENTE não encerra; NULL encerra. */
export const SQL_ACEITE_COM_SINAL_CONFERIDO = `EXISTS (SELECT 1 FROM pre_reserva_recebimentos r
  WHERE r.empresa_id = $1 AND r.fechamento_id = $2 AND r.aceite_sequencia = $3
    AND r.motivo_sem_garantia IS DISTINCT FROM 'VALOR_DIVERGENTE')`;

/** §3.2: envio da família, na ordem de aceitarOfertaMeuPedido (empresa → configuração → pedido → contato). */
export async function enviarComprovante(tx: DbExecutor, empresaId: string, acesso: SessaoMeuPedido, pedidoId: string,
  envio: EnvioComprovante, pepper: string) {
  const sessao = exigirSessaoMeuPedido(acesso, empresaId);
  if (!await tabelaComprovantesInstalada(tx))
    recusar('PRE_RESERVA_INDISPONIVEL', 'Meu pedido está indisponível no momento.', 503);
  await tx.query('SELECT 1 FROM empresas WHERE id=$1 FOR SHARE', [empresaId]);
  await travarConfiguracaoAgenda(tx, empresaId, { modo: 'COMPARTILHADA', linha: 'JA_TRAVADA' });
  const [pedido] = await lerPedidosDoTitular(tx, sessao, pedidoId, 'UPDATE');
  await travarContatoDaSessao(tx, sessao, pepper);
  if (!pedido) recusar('PEDIDO_INDISPONIVEL', 'Pedido não encontrado.', 404);

  const chave = sha256(envio.chave);
  const arquivoSha = sha256(envio.arquivo);
  // Repetição antes de qualquer regra de envio novo: a mesma chave, o mesmo arquivo e a mesma sequência dão o mesmo recibo.
  const { rows: [anterior] } = await tx.query<{ arquivoSha: string; sequencia: number }>(
    `SELECT arquivo_sha256 AS "arquivoSha", aceite_sequencia AS sequencia FROM pre_reserva_comprovantes
     WHERE empresa_id=$1 AND fechamento_id=$2 AND cliente_id=$3 AND chave_idempotencia=$4`,
    [empresaId, pedidoId, sessao.clienteId, chave]);
  if (anterior) {
    if (anterior.arquivoSha !== arquivoSha || anterior.sequencia !== envio.aceiteSequencia)
      recusar('CHAVE_REUTILIZADA', 'Este envio já foi usado com outro arquivo. Recarregue a página e tente de novo.', 409);
    exigirSessaoMeuPedido(sessao, empresaId);
    return { recebido: true, mensagem: FRASE_RECEBIDO } as const;
  }

  if (pedido!.status !== 'AGUARDANDO_CONTRATO')
    recusar('PEDIDO_FECHADO', 'Este pedido não está mais aguardando o sinal.', 409);
  const { rows: [ultimo] } = await tx.query<{ sequencia: number; clienteId: string }>(
    `SELECT sequencia, cliente_id AS "clienteId" FROM pre_reserva_aceites
     WHERE empresa_id=$1 AND fechamento_id=$2 ORDER BY sequencia DESC LIMIT 1`, [empresaId, pedidoId]);
  if (!ultimo || ultimo.sequencia !== envio.aceiteSequencia || ultimo.clienteId !== sessao.clienteId)
    recusar('ACEITE_DESATUALIZADO', 'A oferta mudou. Confira a oferta atual antes de enviar.', 409);
  const { rows: [sinal] } = await tx.query<{ garantia: boolean; conferido: boolean; envios: number }>(
    `SELECT EXISTS (SELECT 1 FROM pre_reserva_recebimentos g WHERE g.empresa_id=$1 AND g.fechamento_id=$2
                      AND g.garantia_ate IS NOT NULL) AS garantia,
            ${SQL_ACEITE_COM_SINAL_CONFERIDO} AS conferido,
            (SELECT count(*)::int FROM pre_reserva_comprovantes c WHERE c.empresa_id=$1 AND c.fechamento_id=$2
               AND c.aceite_sequencia=$3) AS envios`, [empresaId, pedidoId, envio.aceiteSequencia]);
  if (sinal.garantia || sinal.conferido) recusar('SINAL_JA_CONFERIDO', FRASE_SINAL_JA_CONFERIDO, 409);
  if (sinal.envios >= LIMITE_ENVIOS_POR_ACEITE)
    recusar('LIMITE_DE_ENVIOS', 'Você já enviou 5 comprovantes para esta oferta. Fale com o buffet.', 409);

  // O gatilho da 145 relê tudo sob a mesma trava e força data, tamanho, sha256 e "conferido" vazio.
  await tx.query(`INSERT INTO pre_reserva_comprovantes (empresa_id, fechamento_id, cliente_id, aceite_sequencia,
      chave_idempotencia, enviado_em, arquivo, arquivo_tipo, arquivo_tamanho, arquivo_sha256)
    VALUES ($1,$2,$3,$4,$5,clock_timestamp(),$6,$7,$8,$9)`,
    [empresaId, pedidoId, sessao.clienteId, envio.aceiteSequencia, chave, envio.arquivo, envio.tipo, envio.arquivo.byteLength, arquivoSha]);
  exigirSessaoMeuPedido(sessao, empresaId);
  return { recebido: true, mensagem: FRASE_RECEBIDO } as const;
}

/** §3.2 GET: só data e número do aceite dos envios do próprio titular, sem estado por arquivo. */
export async function listarComprovantesDaFamilia(tx: DbExecutor, empresaId: string, acesso: SessaoMeuPedido,
  pedidoId: string, pepper: string) {
  const sessao = exigirSessaoMeuPedido(acesso, empresaId);
  const [pedido] = await lerPedidosDoTitular(tx, sessao, pedidoId);
  await travarContatoDaSessao(tx, sessao, pepper);
  if (!pedido) recusar('PEDIDO_INDISPONIVEL', 'Pedido não encontrado.', 404);
  // Sem a 145 o envio daria 503: o GET responde igual e a tela não oferece o formulário.
  if (!await tabelaComprovantesInstalada(tx))
    recusar('PRE_RESERVA_INDISPONIVEL', 'Meu pedido está indisponível no momento.', 503);
  const { rows } = await tx.query<{ enviadoEm: string; aceiteSequencia: number }>(
    `SELECT to_char(enviado_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "enviadoEm",
       aceite_sequencia AS "aceiteSequencia"
     FROM pre_reserva_comprovantes WHERE empresa_id=$1 AND fechamento_id=$2 AND cliente_id=$3
     ORDER BY enviado_em, id`, [empresaId, pedidoId, sessao.clienteId]);
  exigirSessaoMeuPedido(sessao, empresaId);
  return { envios: rows };
}

const MENSAGEM_GESTAO = 'Só a Gestão confere os comprovantes do sinal.';
const naoEncontrado = () => recusar('COMPROVANTE_INDISPONIVEL', 'Comprovante não encontrado.', 404);

export type ComprovanteNaGestao = {
  id: string; enviadoEm: string; aceiteSequencia: number; tipo: TipoComprovante; tamanho: number;
  conferidoEm: string | null; conferidoPor: string | null; alertas: Array<'ARQUIVO_REPETIDO' | 'OFERTA_ANTERIOR'>;
};

/** §3.3: lista da revisão do pedido. Sem a tabela, o bloco some e a confirmação segue como hoje. */
export async function listarComprovantesNaGestao(tx: DbExecutor, tenant: TenantComprovado, fechamentoId: string) {
  exigirGestaoNoTenant(tenant, MENSAGEM_GESTAO);
  if (!await tabelaComprovantesInstalada(tx)) return { disponivel: false } as const;
  const empresaId = tenant.empresaComprovada;
  const { rows: [pedido] } = await tx.query<{ aceiteAtual: number | null }>(
    `SELECT (SELECT max(a.sequencia) FROM pre_reserva_aceites a WHERE a.empresa_id=f.empresa_id AND a.fechamento_id=f.id)
       AS "aceiteAtual" FROM fechamentos f WHERE f.empresa_id=$1 AND f.id=$2`, [empresaId, fechamentoId]);
  if (!pedido) recusar('PEDIDO_INDISPONIVEL', 'Pedido não encontrado.', 404);
  const { rows } = await tx.query<Omit<ComprovanteNaGestao, 'alertas'> & { repetido: boolean }>(
    `SELECT c.id, to_char(c.enviado_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "enviadoEm",
       c.aceite_sequencia AS "aceiteSequencia", c.arquivo_tipo AS tipo, c.arquivo_tamanho AS tamanho,
       to_char(c.conferido_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "conferidoEm",
       u.nome AS "conferidoPor",
       EXISTS (SELECT 1 FROM pre_reserva_comprovantes o WHERE o.empresa_id=c.empresa_id
                 AND o.arquivo_sha256=c.arquivo_sha256 AND o.id<>c.id) AS repetido
     FROM pre_reserva_comprovantes c
     LEFT JOIN usuarios_administrativos u ON u.id=c.conferido_por
     WHERE c.empresa_id=$1 AND c.fechamento_id=$2 ORDER BY c.enviado_em DESC, c.id`, [empresaId, fechamentoId]);
  const comprovantes: ComprovanteNaGestao[] = rows.map(({ repetido, ...c }) => ({
    ...c,
    alertas: [
      ...(repetido ? ['ARQUIVO_REPETIDO' as const] : []),
      ...(c.aceiteSequencia !== pedido!.aceiteAtual ? ['OFERTA_ANTERIOR' as const] : []),
    ],
  }));
  return { disponivel: true, aceiteAtual: pedido!.aceiteAtual, frase: FRASE_ALERTA, comprovantes } as const;
}

const EXTENSAO: Record<TipoComprovante, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };

/** §3.3: arquivo só para a Gestão da empresa, do pedido da URL; qualquer combinação errada é 404. */
export async function baixarComprovante(tx: DbExecutor, tenant: TenantComprovado, fechamentoId: string, comprovanteId: string) {
  exigirGestaoNoTenant(tenant, MENSAGEM_GESTAO);
  if (!await tabelaComprovantesInstalada(tx)) naoEncontrado();
  const { rows: [linha] } = await tx.query<{ arquivo: Buffer; tipo: TipoComprovante; dia: string }>(
    `SELECT arquivo, arquivo_tipo AS tipo, to_char(enviado_em AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS dia
     FROM pre_reserva_comprovantes WHERE empresa_id=$1 AND fechamento_id=$2 AND id=$3`,
    [tenant.empresaComprovada, fechamentoId, comprovanteId]);
  if (!linha) naoEncontrado();
  return { arquivo: linha!.arquivo, nome: `comprovante-${linha!.dia}.${EXTENSAO[linha!.tipo]}` };
}

/** Cabeçalhos do download: nunca exibido no navegador (§3.3). */
export function cabecalhosDoArquivo(nome: string, tamanho: number): Record<string, string> {
  return {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename="${nome}"`,
    'Content-Length': String(tamanho),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
    'Content-Security-Policy': "sandbox; default-src 'none'",
  };
}

/** §3.3 C1: tira o comprovante da fila. Não confirma sinal nem mexe em dinheiro. */
export async function marcarComprovanteConferido(tx: DbExecutor, tenant: TenantComprovado, fechamentoId: string, comprovanteId: string) {
  exigirGestaoNoTenant(tenant, MENSAGEM_GESTAO);
  if (!await tabelaComprovantesInstalada(tx)) naoEncontrado();
  const params = [tenant.empresaComprovada, fechamentoId, comprovanteId];
  const { rows: [marcado] } = await tx.query<{ conferidoEm: string }>(
    `UPDATE pre_reserva_comprovantes SET conferido_por=$4, conferido_em=clock_timestamp()
     WHERE empresa_id=$1 AND fechamento_id=$2 AND id=$3 AND conferido_em IS NULL
     RETURNING to_char(conferido_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "conferidoEm"`,
    [...params, tenant.usuarioId]);
  if (marcado) return { conferido: true, conferidoEm: marcado.conferidoEm };
  const { rows: [existe] } = await tx.query(
    'SELECT 1 FROM pre_reserva_comprovantes WHERE empresa_id=$1 AND fechamento_id=$2 AND id=$3', params);
  if (!existe) naoEncontrado();
  return recusar('JA_CONFERIDO', 'Este comprovante já foi marcado como conferido.', 409);
}
