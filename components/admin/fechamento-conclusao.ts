import { ehUuid, urlDoContrato } from './contrato-url.ts';
import type { Buscador, ResultadoFechamento } from './fechamento-preparacao.ts';

/**
 * F3a-1: confirmar a revisão cria o fechamento e, quando ele já está pronto para contrato (revisão comercial
 * DISPENSADA ⇒ AGUARDANDO_CONTRATO), gera o contrato na sequência e abre a tela dele. Com aprovação exigida, só cria.
 *
 * A criação leva a chave da intenção (uuid da tela, só em memória): repetir o MESMO pedido com a mesma chave devolve o
 * fechamento já criado (servidor, auditoria), então "Tentar de novo" depois de uma resposta perdida nunca cria outro.
 * A geração do contrato já é idempotente por fechamento (`gerarContrato` devolve o existente).
 */
export const ENDPOINT_CONTRATOS = '/api/admin/contratos';
export const MENSAGEM_NAO_CONFIRMADO = 'Não foi possível confirmar a criação do fechamento.';
const MENSAGEM_CONTRATO = 'Não foi possível gerar o contrato agora.';

export type RevisaoDaPrevia = 'DISPENSADA' | 'EXIGIDA' | null | undefined;
export type MotivoDaRevisao = 'NEGOCIACAO' | 'PIX_PARCELADO';

/** Rótulo do botão da revisão: diz o que vai acontecer (a prévia já sabe se precisa de aprovação). */
export function rotuloConfirmar(revisao: RevisaoDaPrevia): string {
    if (revisao === 'DISPENSADA') return 'Confirmar e gerar contrato';
    if (revisao === 'EXIGIDA') return 'Confirmar e pedir aprovação';
    return 'Confirmar e criar fechamento';
}

/** Motivo da aprovação, em texto, a partir dos motivos da prévia. */
export function textoMotivos(motivos: readonly string[] | null | undefined): string {
    const partes = (motivos ?? []).map((m): string | null => m === 'NEGOCIACAO' ? 'o valor combinado é diferente da tabela'
        : m === 'PIX_PARCELADO' ? 'o PIX parcelado precisa de aprovação' : null).filter((x): x is string => Boolean(x));
    return partes.length ? `Motivo: ${partes.join(' e ')}.` : '';
}
/** Fechamento criado e contrato recusado: o motivo é o do servidor. */
export function textoFalhaContrato(erro: string): string {
    return `Fechamento criado. O contrato não foi gerado: ${erro.trim().replace(/\.+$/, '')}.`;
}

/**
 * Uma chave por pedido: a mesma enquanto o pedido (JSON do formulário validado) não muda; pedido diferente ⇒ chave nova.
 * Fica só na memória da tela (nada em armazenamento do navegador).
 */
export function criarChaveiro(gerar: () => string) {
    let atual: { pedido: string; chave: string } | null = null;
    return { para(pedido: string) { if (!atual || atual.pedido !== pedido) atual = { pedido, chave: gerar() }; return atual.chave; } };
}

/** O que fazer depois de criar: só AGUARDANDO_CONTRATO gera o contrato; estado inesperado fica na tela de criado. */
export function etapaDepoisDeCriar(status: string): 'GERAR' | 'APROVACAO' | 'CRIADO' {
    return status === 'AGUARDANDO_CONTRATO' ? 'GERAR' : status === 'AGUARDANDO_APROVACAO' ? 'APROVACAO' : 'CRIADO';
}

type RespostaHttp = Awaited<ReturnType<Buscador>>;
type Corpo = { ok?: boolean; data?: unknown; erro?: unknown; codigo?: unknown };
async function lerCorpo(r: RespostaHttp): Promise<Corpo | null> {
    try { const b = await r.json(); return b && typeof b === 'object' ? b as Corpo : null; } catch { return null; }
}
const enviar = (buscar: Buscador, url: string, corpo: object) =>
    buscar(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
/** `adminFetch` lança `enviado: false` quando nada saiu (sessão encerrada, contexto mudou): repetir é seguro. */
const naoEnviado = (e: unknown) => Boolean(e && typeof e === 'object' && (e as { enviado?: unknown }).enviado === false);
const mensagem = (e: unknown, padrao: string) => e instanceof Error && e.message ? e.message : padrao;
/** Criação confirmada só com id UUID (o critério da tela de contratos) e status não vazio (desconhecido segue para a tela de criado). */
export function resultadoValido(d: unknown): ResultadoFechamento | null {
    const x = d as Partial<ResultadoFechamento> | null;
    return x && ehUuid(x.fechamentoId) && typeof x.status === 'string' && x.status.trim()
        ? { fechamentoId: x.fechamentoId, status: x.status } : null;
}

/**
 * Desfecho da criação pelo endpoint do painel.
 * - NAO_CONFIRMADO: sem resposta legível (rede, 5xx, corpo inválido): pode ter sido criado ⇒ tentar de novo com o MESMO
 *   pedido e a MESMA chave;
 * - NAO_ENVIADO: nada saiu (erro antes do envio); RECUSADO: recusa definitiva; VALOR_MUDOU: 409 TOTAL_TABELA_MUDOU;
 * DESCONTO_MUDOU: 409 REGRAS_PAGAMENTO_MUDARAM (F2b: o desconto da forma de pagamento mudou desde a revisão).
 */
export type DesfechoCriacao =
    | { tipo: 'CRIADO'; data: ResultadoFechamento }
    | { tipo: 'VALOR_MUDOU' }
    | { tipo: 'DESCONTO_MUDOU' }
    | { tipo: 'SESSAO' }
    | { tipo: 'RECUSADO'; erro: string; codigo: string | null }
    | { tipo: 'NAO_ENVIADO'; erro: string }
    | { tipo: 'NAO_CONFIRMADO'; erro: string };

export async function criarFechamento(buscar: Buscador, endpoint: string, corpo: object): Promise<DesfechoCriacao> {
    let r: RespostaHttp;
    try { r = await enviar(buscar, endpoint, corpo); } catch (e) {
        return naoEnviado(e) ? { tipo: 'NAO_ENVIADO', erro: mensagem(e, MENSAGEM_NAO_CONFIRMADO) } : { tipo: 'NAO_CONFIRMADO', erro: MENSAGEM_NAO_CONFIRMADO };
    }
    // Ordem: sessão; 5xx é incerto antes de ler o corpo; sucesso só com dados válidos; erro só com 4xx e envelope da API
    // (ok=false e mensagem), e só então "valor mudou" (409 TOTAL_TABELA_MUDOU) ou recusa. O resto é incerto: pode ter sido criado.
    if (r.status === 401) return { tipo: 'SESSAO' };
    const incerto = { tipo: 'NAO_CONFIRMADO', erro: MENSAGEM_NAO_CONFIRMADO } as const;
    if (r.status >= 500) return incerto;
    const body = await lerCorpo(r);
    if (r.ok) { const data = body?.ok === true ? resultadoValido(body.data) : null; return data ? { tipo: 'CRIADO', data } : incerto; }
    if (r.status < 400 || r.status >= 500 || body?.ok !== false || typeof body.erro !== 'string' || !body.erro.trim()) return incerto;
    const codigo = typeof body.codigo === 'string' ? body.codigo : null;
    if (r.status === 409 && codigo === 'TOTAL_TABELA_MUDOU') return { tipo: 'VALOR_MUDOU' };
    if (r.status === 409 && codigo === 'REGRAS_PAGAMENTO_MUDARAM') return { tipo: 'DESCONTO_MUDOU' };
    return { tipo: 'RECUSADO', erro: body.erro, codigo };
}

export type DesfechoContrato = { tipo: 'GERADO'; url: string } | { tipo: 'SESSAO' } | { tipo: 'FALHOU'; erro: string };

/**
 * Gera (ou reabre, se já existe) o contrato do fechamento. Falha mostra o motivo do servidor e permite tentar de novo.
 * GERADO só com ok=true e contratoId UUID: sem ele a tela não sabe qual contrato abrir, então fica em FALHOU (repetível).
 */
export async function gerarContrato(buscar: Buscador, fechamentoId: string): Promise<DesfechoContrato> {
    let r: RespostaHttp;
    try { r = await enviar(buscar, ENDPOINT_CONTRATOS, { fechamentoId }); } catch (e) { return { tipo: 'FALHOU', erro: mensagem(e, MENSAGEM_CONTRATO) }; }
    if (r.status === 401) return { tipo: 'SESSAO' };
    const body = await lerCorpo(r);
    const contratoId = (body?.data as { versao?: { contratoId?: unknown } } | null | undefined)?.versao?.contratoId;
    if (r.ok && body?.ok === true && ehUuid(contratoId)) return { tipo: 'GERADO', url: urlDoContrato(contratoId, { pdfAuto: true }) };
    return { tipo: 'FALHOU', erro: !r.ok && typeof body?.erro === 'string' && body.erro.trim() ? body.erro : MENSAGEM_CONTRATO };
}

/** Fim da conclusão depois de o fechamento existir. INTERROMPIDO: a tela saiu antes de gerar (nenhum pedido feito). */
export type Conclusao =
    | { tipo: 'CONTRATO'; fechamento: ResultadoFechamento; url: string }
    | { tipo: 'CONTRATO_FALHOU'; fechamento: ResultadoFechamento; erro: string }
    | { tipo: 'APROVACAO'; fechamento: ResultadoFechamento }
    | { tipo: 'CRIADO'; fechamento: ResultadoFechamento }
    | { tipo: 'SESSAO_NO_CONTRATO'; fechamento: ResultadoFechamento }
    | { tipo: 'INTERROMPIDO' };

export async function continuarDepoisDeCriar(buscar: Buscador, fechamento: ResultadoFechamento,
    opcoes: { ativo: () => boolean; aoGerar?: (fechamento: ResultadoFechamento) => void }): Promise<Conclusao> {
    const etapa = etapaDepoisDeCriar(fechamento.status);
    if (etapa !== 'GERAR') return { tipo: etapa, fechamento };
    if (!opcoes.ativo()) return { tipo: 'INTERROMPIDO' };
    opcoes.aoGerar?.(fechamento);
    const g = await gerarContrato(buscar, fechamento.fechamentoId);
    if (g.tipo === 'GERADO') return { tipo: 'CONTRATO', fechamento, url: g.url };
    if (g.tipo === 'SESSAO') return { tipo: 'SESSAO_NO_CONTRATO', fechamento };
    return { tipo: 'CONTRATO_FALHOU', fechamento, erro: g.erro };
}

/** Criação pelo painel + continuação. Desfechos sem fechamento voltam como vieram da criação. */
export async function concluirFechamento(buscar: Buscador, entrada: { endpoint: string; corpo: object; ativo: () => boolean; aoGerar?: (fechamento: ResultadoFechamento) => void }): Promise<Exclude<DesfechoCriacao, { tipo: 'CRIADO' }> | Conclusao> {
    const criado = await criarFechamento(buscar, entrada.endpoint, entrada.corpo);
    if (criado.tipo !== 'CRIADO') return criado;
    return continuarDepoisDeCriar(buscar, criado.data, { ativo: entrada.ativo, aoGerar: entrada.aoGerar });
}
