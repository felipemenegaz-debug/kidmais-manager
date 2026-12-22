'use client';
import {
    cancelarRenovacaoDeSessao, concluirRenovacaoDeSessao, contextoDaPagina, contextoMudou, encerrarBuscasDaAba, guardarAvisoDeContexto, iniciarRenovacaoDeSessao,
    encerrarTrocaDeEmpresa, fimDaTrocaEmCurso, iniciarTrocaDeEmpresa, marcaDaSessao, registrarContextoEmpresa, reiniciarContextoEmpresa, renovacaoDeSessaoEmCurso,
    saidaDaSessaoEmAndamento, sessaoObsoletaDesde, type MarcaDaSessao,
} from './contexto-empresa-cliente';
import { conversaSoLeu, dependeDaResposta, ehConsulta } from './consultas-admin';
import { loginDestaPagina } from './retorno-login';
import { CABECALHO_SEM_USO, cabecalhoDaLeitura, leituraSemUso } from './uso-da-pagina';
import { anotarResultadoPendente, decidirFalhaSessao, enderecoFinal, registrarResultadoMantido, sessaoValida } from '../enderecos/cliente';

type InfoSessao = { ok?: boolean; data?: { usuarioId?: string | null; sessaoId?: string; csrf?: string; contexto?: { empresaAtual?: { id: string } | null } } };

/**
 * Erro das telas administrativas com a causa tipada (lote de importação, plano rev. 2 R2-3). A mensagem é a mesma de
 * antes: quem só lê `message` não muda. `enviado` diz se o pedido chegou a sair para o servidor. Em leitura, `false` quer
 * dizer que nada foi entregue, mesmo que o pedido tenha saído (leitura direta, decidirPelaSessao).
 */
export type TipoErroContexto = 'ENDERECO_EM_VERIFICACAO' | 'SESSAO_NAO_CONFIRMADA' | 'CONTEXTO_MUDOU' | 'SESSAO_ENCERRADA' | 'REDE' | 'RESULTADO_INCERTO' | 'RECUSADA_PELO_CONTEXTO';
export class ErroContextoAdmin extends Error {
    readonly tipo: TipoErroContexto;
    readonly enviado: boolean;
    constructor(tipo: TipoErroContexto, mensagem: string, enviado: boolean) {
        super(mensagem);
        this.tipo = tipo;
        this.enviado = enviado;
    }
}

export const AVISO_RESULTADO_INCERTO = 'Resultado incerto: a operação pode ou não ter sido concluída. Confira antes de repetir — nada é reenviado automaticamente.';

/**
 * Leitura da sessão para confirmar o contexto. Distingue sessão encerrada (resposta válida sem usuário) de FALHA
 * na própria confirmação (rede, HTTP não-2xx ou corpo inválido): na falha o contexto é desconhecido.
 * "Encerrada" de uma leitura que saiu antes de uma troca de empresa desta página é OBSOLETA (sessão anterior, já
 * revogada pela troca): não vale como fim da sessão nova (lib/http/contexto-empresa-cliente.ts, iniciarTrocaDeEmpresa).
 * Leitura VÁLIDA nas mesmas condições também pode ser da sessão anterior (10º parecer, P2): ela não é usada. A confirmação
 * espera a troca terminar e lê de novo uma vez; troca concluída aparece como outra sessão ou empresa, troca recusada
 * como a mesma (11º parecer):
 *   - a espera tem prazo próprio (ESPERA_DA_TROCA.prazoMs) e termina com o cancelamento do sinal, quando houver;
 *   - prazo vencido, cancelamento ou nova troca durante a releitura → FALHA (contexto indeterminado), nunca "mudou":
 *     leitura descartada sem afirmar troca, escrita ainda não enviada não sai, escrita respondida mantém o aviso do
 *     resultado conhecido (AVISO_ESCRITA_CONFIRMADA_SEM_CONTEXTO, incerto ou recusada).
 *   - toda releitura que também cruzou uma troca é FALHA, com ou sem usuário (12º parecer): nunca "mudou" nem "encerrada".
 * A confirmação válida devolve a marca usada; adminFetch a confere de novo, sem await, imediatamente antes do envio.
 * O 401 continua uma falha com status (a decisão da troca de host e o descarte pós-resposta dependem disso), mas leva
 * `fimDaSessao`: true quando é da geração vigente (fim real), false quando é obsoleto como o "encerrada" acima (Recorte 5,
 * r12). O 401 obsoleto também cruzou uma troca desta página: segue a mesma espera e releitura da "obsoleta".
 */
/**
 * Prazo da espera pelo fim da troca de empresa desta página (Recorte 5, r12: 15 s). Esgotado com a troca ainda pendente,
 * nada é entregue, descartado, travado nem navegado: a própria troca, se concluir, descarta a página.
 * `ESPERA_DA_TROCA.prazoMs` é o mesmo valor, ajustável nos testes.
 */
export const PRAZO_ESPERA_DA_TROCA_MS = 15_000;
export const ESPERA_DA_TROCA = { prazoMs: PRAZO_ESPERA_DA_TROCA_MS };

/** Espera a troca em curso nesta página terminar, com prazo e cancelamento. 'terminou' também quando não há troca. */
function esperarFimDaTroca(signal?: AbortSignal | null): Promise<'terminou' | 'prazo' | 'cancelada'> {
    const fim = fimDaTrocaEmCurso();
    if (!fim) return Promise.resolve('terminou');
    if (signal?.aborted) return Promise.resolve('cancelada');
    return new Promise((resolver) => {
        let encerrado = false;
        const concluir = (r: 'terminou' | 'prazo' | 'cancelada') => {
            if (encerrado) return;
            encerrado = true;
            clearTimeout(prazo);
            signal?.removeEventListener('abort', aoCancelar);
            resolver(r);
        };
        const aoCancelar = () => concluir('cancelada');
        const prazo = setTimeout(() => concluir('prazo'), ESPERA_DA_TROCA.prazoMs);
        signal?.addEventListener('abort', aoCancelar, { once: true });
        fim.then(() => concluir('terminou'), () => concluir('terminou'));
    });
}
// 15º parecer, P2: "encerrada" também leva a marca que a classificou; quem retoma o await a confere de novo.
// Falha com `status` = HTTP não-2xx da leitura da sessão (troca de host, F2a). `local` = decidida aqui (troca desta página
// pendente, prazo da espera ou cancelamento pelo sinal): não diz nada do servidor e não alimenta a troca de host.
// O 401 também leva a marca que o classificou (revisão do merge a6c070f1, P2): `fimDaSessao` diz só o que valia na
// chegada da resposta; quem usa a confirmação depois de um await confere a marca de novo (fimConfirmado/cruzouTroca).
type Confirmacao = { estado: 'valida'; info: InfoSessao; marca: MarcaDaSessao } | { estado: 'encerrada'; marca: MarcaDaSessao } | { estado: 'obsoleta' } | { estado: 'falha'; status?: number; local?: true; fimDaSessao?: boolean; marca?: MarcaDaSessao; saida?: true };
const FALHA_LOCAL: Confirmacao = { estado: 'falha', local: true };
// `saida` = a causa foi a saída da página, decidida UMA vez na classificação (Astra r1, P2): quem consome não relê o prazo.
const FALHA_NA_SAIDA: Confirmacao = { estado: 'falha', local: true, saida: true };
const falhaNaSaida = (c: Confirmacao) => c.estado === 'falha' && c.saida === true;
/** Falha que vale como indício de troca de host: não 401 (fim real) e não decidida localmente. */
const falhaDoServidor = (c: Confirmacao): c is { estado: 'falha'; status?: number } => c.estado === 'falha' && !('local' in c && c.local) && c.status !== 401;
/** Falha decidida aqui (troca desta página pendente, prazo da espera, releitura cruzada ou cancelamento). */
const falhaLocal = (c: Confirmacao) => c.estado === 'falha' && c.local === true;
/**
 * Fim da sessão confirmado: resposta válida sem usuário ou 401, ambos da geração vigente (Recorte 5, r11/r12) AGORA.
 * A marca é conferida no momento da pergunta, não só na chegada da resposta: uma troca desta página que começou entre a
 * classificação e quem a consome (o wrapper que trava a busca, ou o chamador depois de um await) torna a resposta antiga,
 * e resposta antiga não trava nem encerra nada (revisão do merge a6c070f1, P2).
 */
const fimConfirmado = (c: Confirmacao) => (c.estado === 'encerrada' && !sessaoObsoletaDesde(c.marca))
    || (c.estado === 'falha' && c.fimDaSessao === true && c.marca !== undefined && !sessaoObsoletaDesde(c.marca));
/**
 * A confirmação cruzou uma troca desta página: obsoleta, 401 da sessão anterior (Recorte 5, r12) ou cuja marca deixou de
 * valer depois, ou válida/encerrada cuja marca deixou de valer na volta do await.
 */
function cruzouTroca(c: Confirmacao): boolean {
    return c.estado === 'obsoleta'
        || (c.estado === 'falha' && c.status === 401 && (c.fimDaSessao === false || (c.marca !== undefined && sessaoObsoletaDesde(c.marca))))
        || ((c.estado === 'valida' || c.estado === 'encerrada') && sessaoObsoletaDesde(c.marca));
}
/**
 * 14º e 15º pareceres, P2: todo descarte com navegação do adminFetch passa por aqui. Com a troca desta página pendente,
 * a navegação é dela (aceita → painel; recusada → a página fica): nada navega daqui; a escrita guarda o aviso do
 * resultado conhecido para a próxima tela. O helper global de contexto não muda.
 */
function descartarPagina(aviso: string | undefined, destino: string | undefined, origem: 'escrita' | 'descarte'): void {
    if (fimDaTrocaEmCurso()) {
        if (origem === 'escrita' && aviso) guardarAvisoDeContexto(aviso, 'escrita');
        return;
    }
    reiniciarContextoEmpresa(aviso, destino, origem);
}
/**
 * Saída da página (25/11/2026): depois de `pagehide`, ou de um `beforeunload` recente, a navegação completa pode abortar a
 * leitura da sessão. Essa falha não diz nada do servidor: é local (sem aviso, sem descarte, sem alimentar a troca de host),
 * e nada é entregue, como em toda falha. O `beforeunload` vale só por um prazo curto, porque a saída pode ser cancelada
 * (pergunta de alterações não salvas) ou virar download; `pageshow` (volta do bfcache) zera tudo.
 * O prazo usa o relógio monotônico (`performance.now()`): um ajuste do relógio do sistema não estica nem encurta a janela.
 */
const PRAZO_DA_SAIDA_MS = 10_000;
let saidaPedidaEm: number | null = null;
let paginaEscondida = false;
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('beforeunload', () => { saidaPedidaEm = performance.now(); });
    window.addEventListener('pagehide', () => { paginaEscondida = true; });
    window.addEventListener('pageshow', () => { paginaEscondida = false; saidaPedidaEm = null; });
}
const paginaSaindo = () => paginaEscondida || (saidaPedidaEm !== null && performance.now() - saidaPedidaEm < PRAZO_DA_SAIDA_MS);
async function confirmarSessao(signal?: AbortSignal | null, releitura = false): Promise<Confirmacao> {
    const marca = marcaDaSessao();
    try {
        const r = await fetch('/api/admin/autenticacao', { cache: 'no-store', signal, headers: cabecalhoDaLeitura() });
        if (r.status === 401) return { estado: 'falha', status: 401, fimDaSessao: !sessaoObsoletaDesde(marca), marca };
        if (!r.ok) return { estado: 'falha', status: r.status };
        const info = await r.json() as InfoSessao;
        if (!info?.ok) return { estado: 'falha' };
        if (info.data?.usuarioId) {
            if (!sessaoObsoletaDesde(marca)) return { estado: 'valida', info, marca };
            // Releitura também cruzou uma troca: o contexto segue indeterminado (não é mudança confirmada).
            if (releitura) return FALHA_LOCAL;
            if (await esperarFimDaTroca(signal) !== 'terminou') return FALHA_LOCAL;
            return confirmarSessao(signal, true);
        }
        if (!sessaoObsoletaDesde(marca)) return { estado: 'encerrada', marca };
        return releitura ? FALHA_LOCAL : { estado: 'obsoleta' };
    }
    catch (erro) {
        if (signal?.aborted) return FALHA_LOCAL;
        // Só interrupção do transporte (pedido ou leitura do corpo) vira falha da saída; JSON inválido continua sendo
        // falha do servidor mesmo com a saída pedida (Astra r1, P2).
        return paginaSaindo() && !(erro instanceof SyntaxError) ? FALHA_NA_SAIDA : { estado: 'falha' };
    }
}

/**
 * Fim vigente trava e apaga a busca guardada na aba (Recorte 5, r12), decidido NO PONTO DE CONSUMO: todo chamador passa
 * o resultado do await de confirmarSessao por esta função, sem outro await no meio, antes de qualquer ramo (inclusive o
 * do estado final do endereço). A marca é conferida no mesmo instante síncrono em que o chamador decide entre "fim" e "cruzou uma
 * troca": uma troca desta página que começou depois de a resposta chegar torna a resposta antiga, e resposta antiga não
 * trava nada (revisão do merge a6c070f1, P2). Busca travada pelo adminFetch = o chamador decidiu fim da sessão. Nada navega.
 */
function travarNoFim(confirmacao: Confirmacao): Confirmacao {
    if (fimConfirmado(confirmacao)) encerrarBuscasDaAba();
    return confirmacao;
}

export const AVISO_LEITURA_NAO_CONFIRMADA = 'Não foi possível confirmar a empresa ativa depois da leitura. Os dados recebidos foram descartados por segurança.';
export const AVISO_ESCRITA_CONFIRMADA_SEM_CONTEXTO = 'A operação foi concluída, mas não foi possível confirmar a empresa ativa em seguida. A tela foi recarregada; confira o resultado.';
export const AVISO_RECUSADA_SEM_CONTEXTO = 'A operação não foi concluída: o servidor recusou. Os dados da tela anterior foram descartados.';
const empresaDe = (info: InfoSessao) => info.data?.contexto?.empresaAtual?.id ?? null;
/** Troca desta página começou depois de a confirmação prévia validar a sessão: nada foi enviado. */
const erroDaTrocaAntesDoEnvio = (escrita: boolean) => new ErroContextoAdmin('SESSAO_NAO_CONFIRMADA', escrita
    ? 'A empresa ativa pode estar mudando. Nada foi enviado; confira e tente de novo.'
    : 'A empresa ativa pode estar mudando. Tente novamente.', false);

/** Tipo de falha para a decisão da troca de host; 401 é fim real e nunca consulta (plano D4, H23). */
const tipoDaFalha = (status?: number) => status === 403 ? '403' as const : 'falha' as const;

/** Resultado real quando a tela é mantida: nada diz que ela foi recarregada ou descartada, e a escrita não é repetida (G16). */
export const AVISO_LEITURA_EM_VERIFICACAO = 'Não foi possível confirmar a sessão. Os dados recebidos não foram exibidos.';
export const AVISO_ESCRITA_EM_VERIFICACAO = 'A operação foi concluída, mas não foi possível confirmar a sessão em seguida. Não repita; confira o resultado depois de atualizar a página.';
export const AVISO_RECUSADA_EM_VERIFICACAO = 'A operação não foi concluída: o servidor recusou. Confira antes de tentar de novo.';
/** Escrita já entregue a uma tela: o texto não depende de quando a aba chegou ao estado final. */
export const AVISO_ULTIMA_ESCRITA_CONCLUIDA = 'A última operação enviada foi concluída antes de o endereço mudar. Não repita; confira o resultado depois de atualizar a página.';
/** Escrita entregue, com outra enviada depois: fala só desta, sem dizer que é a última e sem entrar no aviso central. */
export const AVISO_ESCRITA_ANTERIOR_CONCLUIDA = 'Esta operação foi concluída antes de o endereço mudar. Não repita; confira o resultado depois de atualizar a página.';
export const AVISO_ENDERECO_MUDOU = 'Este sistema mudou de endereço. Atualize a página.';

export const AVISO_CONSULTA_EM_VERIFICACAO = 'Este sistema mudou de endereço antes de concluir esta consulta. Atualize a página.';

/** O que o pedido significa para o resultado na tela mantida. Consulta é POST que só lê (lib/http/consultas-admin.ts). */
type Natureza = 'leitura' | 'consulta' | 'escrita';
type Situacao = Pick<Response, 'ok' | 'status'>;
const avisoEmVerificacao = (natureza: Natureza, situacao: Situacao, avisoDeSucesso: string) => natureza === 'leitura' ? AVISO_LEITURA_EM_VERIFICACAO
    : natureza === 'consulta' ? AVISO_CONSULTA_EM_VERIFICACAO
        : situacao.ok ? avisoDeSucesso
            : situacao.status >= 500 ? AVISO_RESULTADO_INCERTO : AVISO_RECUSADA_EM_VERIFICACAO;

/** Tela descartada depois da resposta: vale o mesmo resultado da tela mantida, e o que só leu não fala como operação. */
const avisoDoDescarte = (natureza: Natureza, situacao: Situacao, avisoDeLeitura: string, avisoDeSucesso: string) => natureza !== 'escrita' ? avisoDeLeitura
    : situacao.ok ? avisoDeSucesso
        : situacao.status >= 500 ? AVISO_RESULTADO_INCERTO : AVISO_RECUSADA_SEM_CONTEXTO;

/** Sucesso HTTP sem resultado legível, ou conversa que falhou: o servidor pode ter gravado. O texto é o de resultado incerto. */
const SEM_CERTEZA: Situacao = { ok: false, status: 599 };

/**
 * Resultado de uma escrita, decidido quando a resposta chega, antes de qualquer outra coisa: HTTP de sucesso com corpo
 * `ok:false` é recusa. O mesmo valor vale para a resposta e os clones, venha de quem vier a leitura do corpo.
 * Só JSON é lido aqui: PDF e fluxo contínuo seguem o status.
 */
async function situacaoDaResposta(natureza: Natureza, resposta: Response): Promise<Situacao> {
    const situacao: Situacao = { ok: resposta.ok, status: resposta.status };
    if (natureza !== 'escrita' || !resposta.ok || !/^application\/(?:[\w.-]+\+)?json\s*(?:;|$)/i.test(resposta.headers.get('content-type') ?? '')) return situacao;
    try {
        const corpo = await resposta.clone().json() as { ok?: unknown } | null;
        return corpo?.ok === false ? { ok: false, status: situacao.status } : situacao;
    }
    catch {
        return SEM_CERTEZA;
    }
}

/** Resposta já iniciada quando a aba chegou ao estado final: nada é entregue; o resultado da escrita fica registrado. */
function pararSeEnderecoFinal(natureza: Natureza, situacao: Situacao, avisoDeSucesso = AVISO_ESCRITA_EM_VERIFICACAO) {
    if (!enderecoFinal()) return;
    throw erroDeTelaMantida(natureza, situacao, avisoDeSucesso);
}

function erroDeTelaMantida(natureza: Natureza, situacao: Situacao, avisoDeSucesso: string) {
    const aviso = avisoEmVerificacao(natureza, situacao, avisoDeSucesso);
    if (natureza === 'escrita') registrarResultadoNaTela(aviso);
    return new ErroContextoAdmin('ENDERECO_EM_VERIFICACAO', aviso, true);
}

function registrarResultadoNaTela(aviso: string) {
    guardarAvisoDeContexto(aviso, 'escrita');
    registrarResultadoMantido(aviso);
}

/**
 * A resposta entregue segue protegida enquanto quem chamou a usa: se a aba chegar ao estado final, ler o corpo, `status`
 * ou `ok` falha com o resultado real, e a continuação do componente (ir ao login ou a outra tela, por exemplo) não
 * acontece. Fora de migração nada muda, porque a aba nunca chega ao estado final.
 */
function protegerResposta(natureza: Natureza, resposta: Response, situacao: Situacao, avisoDeSucesso = AVISO_ESCRITA_EM_VERIFICACAO, ehDoUltimoEnvio: () => boolean = () => true): Response {
    const original: Situacao = { ok: resposta.ok, status: resposta.status };
    const parar = () => {
        if (!enderecoFinal()) return;
        if (ehDoUltimoEnvio()) throw erroDeTelaMantida(natureza, situacao, avisoDeSucesso);
        // Outra escrita saiu depois desta: o resultado dela é o do aviso central, e este não fala por ela.
        throw new ErroContextoAdmin('ENDERECO_EM_VERIFICACAO', avisoEmVerificacao(natureza, situacao, AVISO_ESCRITA_ANTERIOR_CONCLUIDA), true);
    };
    for (const metodo of ['json', 'text', 'blob', 'arrayBuffer', 'formData'] as const) {
        const ler = (resposta[metodo] as () => Promise<unknown>).bind(resposta);
        Object.defineProperty(resposta, metodo, {
            configurable: true,
            value: async () => {
                try {
                    const valor = await ler();
                    parar();
                    return valor;
                }
                catch (erro) {
                    parar();
                    throw erro;
                }
            },
        });
    }
    for (const campo of ['ok', 'status'] as const) {
        Object.defineProperty(resposta, campo, {
            configurable: true,
            get: () => {
                parar();
                return original[campo];
            },
        });
    }
    const clonar = resposta.clone.bind(resposta);
    Object.defineProperty(resposta, 'clone', { configurable: true, value: () => protegerResposta(natureza, clonar(), situacao, avisoDeSucesso, ehDoUltimoEnvio) });
    return resposta;
}

/**
 * Confirmação posterior antiga e a troca de empresa desta página ainda sem resultado no prazo, ou confirmação abortada
 * pela saída da página (falhaNaSaida): nada é entregue, e nada é
 * descartado, travado nem navegado com base nessa resposta (a troca, se concluir, descarta a página; se for recusada, a
 * tela e a busca continuam). O resultado real da escrita fica registrado, com o mesmo texto da tela mantida.
 */
function semConfirmacaoNaTroca(natureza: Natureza, situacao: Situacao, avisoDeSucesso: string, envio: Envio | null) {
    const aviso = avisoEmVerificacao(natureza === 'consulta' ? 'leitura' : natureza, situacao, avisoDeSucesso);
    if (natureza === 'escrita') {
        guardarAvisoDeContexto(aviso, 'escrita');
        envio?.anotar(avisoEmVerificacao(natureza, situacao, AVISO_ULTIMA_ESCRITA_CONCLUIDA));
    }
    return new ErroContextoAdmin('SESSAO_NAO_CONFIRMADA', aviso, true);
}

function anotarResultado(aviso: string) {
    anotarResultadoPendente(() => registrarResultadoNaTela(aviso));
}

/**
 * Vale o resultado da última escrita ENVIADA: a resposta atrasada de um envio anterior não passa por cima dela. Com a aba
 * já no estado final, todo resultado fica registrado, porque nada mais sai. A posição é sempre a do envio, mas a conversa
 * só a ocupa quando a resposta mostra que ela pode ter alterado algo: a que só leu não muda o último lugar.
 */
type Envio = { anotar: (aviso: string) => void; ehUltimo: () => boolean };
let envios = 0;
let ultimoEnvio = 0;
const reservarEnvio = () => ++envios;
function ocuparEnvio(posicao: number): Envio {
    if (posicao > ultimoEnvio) {
        ultimoEnvio = posicao;
        anotarResultadoPendente(null);
    }
    return {
        anotar: (aviso) => { if (enderecoFinal() || posicao === ultimoEnvio) anotarResultado(aviso); },
        ehUltimo: () => posicao === ultimoEnvio,
    };
}
const novoEnvio = () => ocuparEnvio(reservarEnvio());
/** Renovação é confirmada por quem a chamou e fica fora da ordem: só registra com a aba final. */
const ENVIO_DE_RENOVACAO: Envio = {
    anotar: (aviso) => { if (enderecoFinal()) anotarResultado(aviso); },
    ehUltimo: () => true,
};

/** Texto real da tela mantida, para quem troca o erro por uma mensagem própria. */
export function mensagemDoEndereco(erro: unknown) {
    return erro instanceof ErroContextoAdmin && erro.tipo === 'ENDERECO_EM_VERIFICACAO' ? erro.message : null;
}

/** Corpo ilegível vira nulo, como `.catch(() => null)`; o estado final da aba não é confundido com corpo ilegível. */
export async function lerCorpoOuNulo<T>(resposta: Response): Promise<T | null> {
    try {
        return await resposta.json() as T;
    }
    catch (erro) {
        if (mensagemDoEndereco(erro)) throw erro;
        return null;
    }
}

const ENDERECO_MUDOU_NADA_ENVIADO = 'Este sistema mudou de endereço. Nada foi enviado. Atualize a página.';
/** Pedido que ainda não saiu quando a aba chegou ao estado final: nada é enviado e a tela fica como está. */
function pararAntesDoEnvio(escrita: boolean) {
    if (enderecoFinal())
        throw new ErroContextoAdmin('ENDERECO_EM_VERIFICACAO', escrita ? ENDERECO_MUDOU_NADA_ENVIADO : AVISO_ENDERECO_MUDOU, false);
}

/**
 * Caminho normalizado de uma leitura administrativa (texto relativo de `/api/admin/`, onde o servidor recusa com 409 a
 * sessão diferente da do cabeçalho); null para qualquer outro endereço, que segue a regra geral de adminFetch. `literal`:
 * o caminho foi escrito já normalizado.
 */
function caminhoAdministrativo(input: RequestInfo | URL): { caminho: string; literal: boolean } | null {
    if (typeof input !== 'string' || !input.startsWith('/api/admin/')) return null;
    const { pathname } = new URL(input, 'http://local');
    return pathname.startsWith('/api/admin/') ? { caminho: pathname, literal: input.split(/[?#]/, 1)[0] === pathname } : null;
}

/**
 * Sessão da página para a leitura administrativa que dispensa a confirmação prévia; null = confirma antes, como todo o
 * resto. Sem await daqui até o envio.
 */
function sessaoDaLeituraDireta(signal?: AbortSignal | null): string | null {
    if (signal?.aborted || fimDaTrocaEmCurso() || saidaDaSessaoEmAndamento() || renovacaoDeSessaoEmCurso()) return null;
    return contextoDaPagina()?.split(':')[0] || null;
}

type PedidoConferido = { escrita: boolean; origem: 'escrita' | 'descarte'; signal?: AbortSignal | null; aindaValida: () => boolean };
/**
 * Decide o pedido pela sessão lida: antes do envio ou, na leitura direta que não voltou 2xx, depois dele. Síncrona: quem
 * chama usa o resultado sem outro await no meio. Lança quando nada pode ser enviado nem entregue.
 */
function decidirPelaSessao(lidaPrevia: Confirmacao, { escrita, origem, signal, aindaValida }: PedidoConferido) {
    // 15º parecer, P2: "encerrada" cuja marca deixou de valer na volta do await é resposta da sessão anterior a uma troca
    // desta página (obsoleta): nada é enviado e nada vai ao login; a troca decide.
    const previa: Confirmacao = lidaPrevia.estado === 'encerrada' && sessaoObsoletaDesde(lidaPrevia.marca) ? { estado: 'obsoleta' } : lidaPrevia;
    // O estado final do endereço vale antes de qualquer ramo: nada sai, e nada navega nem descarta.
    pararAntesDoEnvio(escrita);
    if (previa.estado === 'falha' && signal?.aborted) throw signal.reason;
    // A saída começou durante a confirmação prévia: ela tem precedência sobre qualquer outro resultado (12º parecer).
    if (saidaDaSessaoEmAndamento())
        throw new ErroContextoAdmin('SESSAO_ENCERRADA', escrita ? 'Saindo da sessão. Nada foi enviado.' : 'Saindo da sessão.', false);
    // Nada navega aqui: só alimenta o estado da aba (403 em aba não armada, ou falha em aba armada). Falha decidida
    // localmente (troca desta página ou cancelamento) não é indício de troca de host.
    if (falhaDoServidor(previa))
        void decidirFalhaSessao({ tipo: tipoDaFalha(previa.status), telaCarregada: true, aindaValida });
    if (previa.estado === 'falha' && !fimConfirmado(previa))
        // Nada foi pedido ao servidor e nada é entregue: o componente só recebe o erro.
        throw new ErroContextoAdmin('SESSAO_NAO_CONFIRMADA', escrita ? 'Não foi possível confirmar a sessão antes do envio. Nada foi enviado.' : 'Não foi possível confirmar a sessão. Tente novamente.', false);
    if (previa.estado === 'obsoleta') {
        // A troca de empresa desta página está em curso: nada é enviado com a sessão anterior; a própria troca navega.
        // Escrita impedida: a próxima tela diz que nada foi enviado. Origem 'escrita' quando a prioridade de avisos (#155)
        // existe; sem ela, o segundo argumento é ignorado.
        if (escrita) (guardarAvisoDeContexto as (texto: string, origem?: 'escrita') => void)(AVISO_ESCRITA_NAO_ENVIADA_NA_TROCA, 'escrita');
        throw new ErroContextoAdmin('CONTEXTO_MUDOU', escrita ? AVISO_ESCRITA_NAO_ENVIADA_NA_TROCA : 'A empresa ou a sessão mudou. Atualizando a página.', false);
    }
    const info: InfoSessao = previa.estado === 'valida' ? previa.info : {};
    // 401 da geração vigente na confirmação prévia é fim real da sessão, como a resposta válida sem usuário (rodada 11 de
    // "Guardar na aba"). A busca guardada já foi travada e apagada em confirmarSessao, antes até do estado final acima.
    if (fimConfirmado(previa) || !info.data?.usuarioId) {
        // Durante a saída iniciada pela própria tela (components/admin/sair.ts) nada é sobreposto: ela já navega.
        if (!saidaDaSessaoEmAndamento()) {
            if (escrita) guardarAvisoDeContexto('Sua sessão terminou antes do envio. Nada foi enviado.', 'escrita');
            // Limpa a página administrativa em memória quando a sessão expira; helper fora de React. Com a troca desta
            // página pendente, quem navega é ela (15º parecer).
            if (!fimDaTrocaEmCurso()) window.location.assign(loginDestaPagina());
        }
        throw new ErroContextoAdmin('SESSAO_ENCERRADA', 'Faça login para continuar.', false);
    }
    // 16º parecer, P2: registrarContextoEmpresa navega quando o contexto registrado difere (ex.: sessão renovada noutra
    // aba). Uma troca desta página que começou entre a validação da confirmação prévia e a retomada desta função é
    // conferida ANTES desse registro: nada é enviado e nada navega; a troca decide. A conferência imediatamente anterior
    // ao envio continua como defesa.
    if (cruzouTroca(previa)) throw erroDaTrocaAntesDoEnvio(escrita);
    if (!registrarContextoEmpresa(info.data.sessaoId!, empresaDe(info), escrita ? 'A empresa ativa ou a sessão mudou antes do envio. Nada foi enviado.' : undefined, origem))
        throw new ErroContextoAdmin('CONTEXTO_MUDOU', 'A empresa ou a sessão mudou. Atualizando a página.', false);
    sessaoValida();
    // Sessão confirmada e cancelada antes do envio: nada sai para o servidor, em leitura ou escrita.
    signal?.throwIfAborted();
    return { data: info.data, marca: previa.marca };
}

/**
 * fetch das telas administrativas: CSRF + sessão da página (x-kidmais-sessao). Nunca repete uma requisição.
 * Se a empresa/sessão mudar no meio do caminho, descarta a página e deixa um aviso com o resultado REAL:
 *   - mudou antes do envio, ou o servidor recusou pelo contexto antigo → nada foi alterado;
 *   - escrita respondida com sucesso, contexto mudou depois → concluída (dados antigos descartados);
 *   - escrita sem resposta (conexão) ou erro 5xx → resultado incerto;
 *   - falha na confirmação da sessão depois da resposta → nada é entregue ao componente: leitura descartada;
 *     escrita confirmada continua "concluída", 5xx continua incerto, recusa continua recusa.
 * A sessão é confirmada antes do envio e depois da resposta. Leitura (GET/HEAD) de `/api/admin/` numa página que já conhece
 * a própria sessão, com o caminho escrito já normalizado e sem troca, saída nem renovação em curso, dispensa a de antes
 * (sessaoDaLeituraDireta): o cabeçalho leva a sessão da página e o servidor recusa se for outra. Com 2xx, a confirmação
 * posterior é a de sempre; sem 2xx ou sem resposta, uma única confirmação decide como a prévia decidiria (decidirPelaSessao).
 * Leitura feita com a página sem uso leva a marca que não renova a sessão (uso-da-pagina.ts); quem chama não a define.
 * `init.signal` vale para a confirmação prévia, para o pedido e, só em leitura, para a confirmação posterior. Escrita já
 * enviada sempre conclui a confirmação posterior sem o sinal: cancelar a espera nunca descarta a página nem muda o aviso
 * do resultado (9º parecer, P2). Evidência já obtida (sessão encerrada, obsoleta ou outra
 * empresa) segue a regra normal mesmo com o sinal abortado. Sem evidência, a confirmação interrompida termina com o motivo
 * do cancelamento e não descarta a página: nada se sabe sobre a sessão, só que ninguém espera mais a resposta.
 */
export async function adminFetch(input: RequestInfo | URL, init: RequestInit = {}, avisoDeSucesso = AVISO_ESCRITA_EM_VERIFICACAO) {
    const escrita = !['GET', 'HEAD'].includes((init.method ?? 'GET').toUpperCase());
    let natureza: Natureza = !escrita ? 'leitura' : ehConsulta(input, init) ? 'consulta' : 'escrita';
    const conversa = natureza === 'escrita' && dependeDaResposta(input);
    // Reautenticação e troca de senha renovam a sessão e são confirmadas por quem as chamou.
    const url = String(input);
    // Na leitura administrativa vale o caminho, e só a autenticação responde a GET: citada na consulta, não conta. Só o
    // endereço grafado diretamente dispensa a posterior; com `.` ou `..` no caminho, a leitura confirma antes e depois.
    const caminhoLido = escrita ? null : caminhoAdministrativo(input);
    const leAutenticacao = caminhoLido?.caminho.replace(/\/+$/, '') === '/api/admin/autenticacao';
    // Leitura escrita com `/api/admin/` cujo caminho sai dele também não vira renovação pela consulta ou pelo fragmento.
    const leituraAdmin = !escrita && typeof input === 'string' && input.startsWith('/api/admin/');
    const renovacao = !leituraAdmin ? url.includes('/api/admin/autenticacao') || url.includes('/api/admin/perfil/senha')
        : url.split(/[?#]/, 1)[0].replace(/\/+$/, '') === '/api/admin/autenticacao';
    // Aviso de escrita = resultado real da operação: nenhum descarte posterior desta página o apaga (G16).
    const origem = escrita ? 'escrita' as const : 'descarte' as const;
    pararAntesDoEnvio(escrita);
    const marcaOperacao = marcaDaSessao();
    const aindaValida = () => !sessaoObsoletaDesde(marcaOperacao) && !saidaDaSessaoEmAndamento();
    const pedido: PedidoConferido = { escrita, origem, signal: init.signal, aindaValida };
    // A leitura da autenticação nunca dispensa a prévia, nem a de caminho com `.`, `..` ou outra grafia que o navegador muda.
    const sessaoDireta = !caminhoLido?.literal || leAutenticacao ? null : sessaoDaLeituraDireta(init.signal);
    const previa = sessaoDireta ? null : decidirPelaSessao(travarNoFim(await confirmarSessao(init.signal)), pedido);
    const headers = new Headers(init.headers);
    headers.set('x-kidmais-sessao', previa ? previa.data.sessaoId! : sessaoDireta!);
    if (previa) headers.set('x-csrf-token', previa.data.csrf ?? '');
    else headers.delete('x-csrf-token');
    // Só para a marca vale o método que o navegador envia, que pode vir de um `Request`, inclusive de outra janela.
    const { method: herdado } = input as { method?: unknown };
    const metodo = (init.method ?? (typeof herdado === 'string' ? herdado : 'GET')).toUpperCase();
    if (['GET', 'HEAD'].includes(metodo) && leituraSemUso()) headers.set(CABECALHO_SEM_USO, '1');
    else headers.delete(CABECALHO_SEM_USO);
    // Última conferência, SEM await daqui até o fetch (12º parecer, P2): uma troca de empresa que começou depois de a
    // confirmação prévia validar a marca (inclusive entre a validação e a retomada desta função) impede o envio. A saída
    // já foi conferida logo depois da retomada, e entre lá e aqui não há await. A reserva da ordem dos envios (F2a) vem
    // depois, para um pedido barrado não ocupar posição.
    if (previa?.marca && sessaoObsoletaDesde(previa.marca))
        throw erroDaTrocaAntesDoEnvio(escrita);
    const posicaoDaConversa = conversa ? reservarEnvio() : 0;
    let envio: Envio | null = natureza !== 'escrita' || conversa ? null : renovacao ? ENVIO_DE_RENOVACAO : novoEnvio();
    let resposta: Response;
    try {
        resposta = await fetch(input, { ...init, headers, cache: 'no-store' });
    }
    catch (erro) {
        if (escrita) {
            (conversa ? ocuparEnvio(posicaoDaConversa) : envio)?.anotar(AVISO_RESULTADO_INCERTO);
            throw new ErroContextoAdmin('RESULTADO_INCERTO', AVISO_RESULTADO_INCERTO, true);
        }
        // Leitura direta sem resposta: a sessão decide primeiro, com os erros da confirmação prévia.
        if (sessaoDireta && !init.signal?.aborted) decidirPelaSessao(travarNoFim(await confirmarSessao(init.signal)), pedido);
        // Leitura: o MESMO erro de antes (nome, pilha, instanceof), só com a causa tipada anexada.
        if (erro instanceof Error) throw Object.assign(erro, { tipo: 'REDE' as const, enviado: true });
        throw new ErroContextoAdmin('REDE', String(erro), true);
    }
    let situacao = await situacaoDaResposta(natureza, resposta);
    if (conversa) {
        if (await conversaSoLeu(resposta)) natureza = 'consulta';
        else {
            envio = ocuparEnvio(posicaoDaConversa);
            // A falha da conversa não prova que nada foi gravado: um rascunho pode ter sido salvo antes dela.
            if (!situacao.ok) situacao = SEM_CERTEZA;
        }
    }
    // Daqui em diante vale o que a resposta mostrou: consulta nunca deixa aviso com prioridade de resultado de escrita.
    const origemDoResultado = natureza === 'escrita' ? 'escrita' as const : 'descarte' as const;
    // Leitura direta sem 2xx: a sessão decide antes de tudo, e esta confirmação, posterior à resposta, vale como a de depois.
    // Não espera o corpo: ele pode demorar, e a sessão encerrada ou trocada não depende dele.
    const conferida = sessaoDireta !== null && !resposta.ok ? decidirPelaSessao(travarNoFim(await confirmarSessao(init.signal)), pedido) : null;
    pararSeEnderecoFinal(natureza, situacao, avisoDeSucesso);
    if (resposta.status === 409) {
        const corpo = await resposta.clone().json().catch(() => null) as { codigo?: string } | null;
        pararSeEnderecoFinal(natureza, situacao, avisoDeSucesso);
        if (conferida) {
            // Leitura direta: a espera do corpo veio depois da decisão. O que começou nela é conferido aqui, sem await até o fim.
            if (saidaDaSessaoEmAndamento()) throw new ErroContextoAdmin('SESSAO_ENCERRADA', 'Saindo da sessão.', false);
            if (conferida.marca && sessaoObsoletaDesde(conferida.marca)) throw erroDaTrocaAntesDoEnvio(false);
            init.signal?.throwIfAborted();
        }
        if (corpo?.codigo === 'AUTENTICACAO_ADMINISTRATIVA') {
            // O servidor recusou ANTES de executar: a página usava uma sessão/empresa que já não é a atual.
            // 15º parecer, P2: com a troca desta página pendente, a recusa é devolvida sem navegar.
            descartarPagina('A empresa ativa ou a sessão mudou antes de a operação ser processada. Nada foi alterado.', undefined, origemDoResultado);
            throw new ErroContextoAdmin('RECUSADA_PELO_CONTEXTO', 'A empresa ou a sessão mudou. Nada foi alterado.', true);
        }
    }
    if (renovacao || conferida) return protegerResposta(natureza, resposta, situacao, avisoDeSucesso);
    // Nenhum dado chega ao componente sem confirmar que a empresa/sessão continuam as mesmas.
    // Escrita já respondida: a confirmação posterior não é cancelável (igual à base), para o cancelamento da espera não
    // descartar a página. Leitura: cancelável; sem evidência, termina com o motivo do cancelamento.
    const sinalDepois = escrita ? undefined : init.signal;
    let depois = travarNoFim(await confirmarSessao(sinalDepois));
    // 13º parecer: ao retomar o await, a marca que validou a sessão é conferida de novo, sem outro await no meio.
    // 14º parecer, P2: uma troca desta página que começou depois da validação (ou que tornou obsoleta a leitura sem
    // usuário) ainda não diz se foi aceita. Nada é decidido com ela pendente: espera a troca terminar (com prazo e, na
    // leitura, cancelamento) e lê a sessão uma vez. Troca aceita aparece como outra sessão/empresa; recusada, como a
    // mesma sessão (resposta entregue). Releitura que também cruza uma troca, prazo ou cancelamento = falha.
    // 15º parecer, P2: vale também para "encerrada" cuja marca deixou de valer na volta do await.
    if (cruzouTroca(depois)) {
        depois = await esperarFimDaTroca(sinalDepois) === 'terminou' ? travarNoFim(await confirmarSessao(sinalDepois, true)) : FALHA_LOCAL;
        if (cruzouTroca(depois)) depois = FALHA_LOCAL;
    }
    // Estado final do endereço antes de qualquer ramo, inclusive 401 e sessão encerrada: resultado real, sem navegar nem descartar.
    pararSeEnderecoFinal(natureza, situacao, avisoDeSucesso);
    if (!escrita && depois.estado === 'falha' && init.signal?.aborted) throw init.signal.reason;
    // Recorte 5, r12: sem resultado da troca desta página (prazo da espera ou releitura que cruzou outra troca, com uma
    // troca ainda pendente), nada é entregue, descartado, travado nem navegado com base nessa resposta; o resultado real
    // da escrita fica registrado com o texto da tela mantida. A própria troca decide a página.
    // 25/11/2026: o mesmo vale para a confirmação abortada pela saída da página (navegação completa já em curso): leitura
    // não entregue e sem aviso falso na tela seguinte; escrita com o resultado registrado; nada navega por cima da saída.
    if ((falhaLocal(depois) && fimDaTrocaEmCurso() !== null) || falhaNaSaida(depois)) throw semConfirmacaoNaTroca(natureza, situacao, avisoDeSucesso, envio);
    if (depois.estado === 'falha') {
        if (falhaDoServidor(depois)) {
            const decisao = await decidirFalhaSessao({ tipo: tipoDaFalha(depois.status), telaCarregada: true, aindaValida });
            pararSeEnderecoFinal(natureza, situacao, avisoDeSucesso);
            // 20º parecer, P2: leitura cancelada durante a decisão do endereço termina com o motivo, sem descartar a página.
            // Depois do estado final (que tem precedência); a escrita já enviada não é cancelável.
            if (!escrita) init.signal?.throwIfAborted();
            if (decisao !== 'COMO_HOJE') {
                // Tela mantida, leitura não entregue, escrita não repetida: sem reiniciar o contexto.
                envio?.anotar(avisoEmVerificacao(natureza, situacao, AVISO_ULTIMA_ESCRITA_CONCLUIDA));
                throw erroDeTelaMantida(natureza, situacao, avisoDeSucesso);
            }
        }
        // Contexto desconhecido: descarta a tela. Escrita já respondida com sucesso continua "concluída" (não vira
        // incerta só porque a confirmação falhou); 5xx continua incerto; recusa continua recusa.
        const aviso = avisoDoDescarte(natureza, situacao, AVISO_LEITURA_NAO_CONFIRMADA, AVISO_ESCRITA_CONFIRMADA_SEM_CONTEXTO);
        // 14º parecer, P2: com a troca desta página ainda pendente, a navegação é dela; os dados não são entregues e o
        // resultado da escrita fica guardado (descartarPagina).
        descartarPagina(aviso, undefined, origemDoResultado);
        throw new ErroContextoAdmin('SESSAO_NAO_CONFIRMADA', aviso, true);
    }
    const encerrada = depois.estado === 'encerrada';
    // Obsoleta (troca de empresa desta página em curso) = contexto mudou, sem ir ao login: o resultado da escrita é avisado.
    if (depois.estado === 'encerrada' || depois.estado === 'obsoleta' || contextoMudou(depois.info.data!.sessaoId!, empresaDe(depois.info))) {
        const aviso = avisoDoDescarte(natureza, situacao,
            'A empresa ativa ou a sessão mudou. Os dados da tela anterior foram descartados.',
            'A operação foi concluída antes da mudança de empresa ou de sessão. Os dados da tela anterior foram descartados; confira o resultado.');
        descartarPagina(aviso, encerrada ? loginDestaPagina() : undefined, origemDoResultado);
        throw new ErroContextoAdmin(encerrada ? 'SESSAO_ENCERRADA' : 'CONTEXTO_MUDOU', aviso, true);
    }
    sessaoValida();
    // Leitura cancelada depois de confirmada: nada é entregue (a sessão válida já contou para a troca de host).
    if (!escrita) init.signal?.throwIfAborted();
    if (natureza !== 'escrita') return protegerResposta(natureza, resposta, situacao, avisoDeSucesso);
    // Escrita entregue: o resultado continua valendo se a aba chegar ao estado final depois, por qualquer caminho.
    envio?.anotar(avisoEmVerificacao(natureza, situacao, AVISO_ULTIMA_ESCRITA_CONCLUIDA));
    return protegerResposta(natureza, resposta, situacao, AVISO_ULTIMA_ESCRITA_CONCLUIDA, envio?.ehUltimo);
}

/** Senha aceita pelo servidor, confirmação indisponível durante a troca de host: o resultado fica, e nada mais sai. */
export const AVISO_RENOVACAO_EM_VERIFICACAO = 'A senha foi aceita, mas não foi possível confirmar a sessão em seguida. Nada mais foi enviado; atualize a página antes de continuar.';

export type ResultadoReautenticacao = { ok: true } | { ok: false; erro: string; senhaIncorreta: boolean };

/**
 * Reautenticação da própria página: confirma a senha, recebe do servidor a renovação (sessão anterior → nova) e só
 * então aceita a sessão nova. Senha incorreta mantém sessão, contexto e formulário intactos.
 */
export async function reautenticarSessao(senha: string): Promise<ResultadoReautenticacao> {
    const confirmada = travarNoFim(await confirmarSessao());
    if (enderecoFinal()) return { ok: false, erro: ENDERECO_MUDOU_NADA_ENVIADO, senhaIncorreta: false };
    // 2ª revisão do merge (c72b9251, P2): resposta que cruzou uma troca desta página (obsoleta, 401 antigo, ou válida/
    // encerrada cuja marca envelheceu antes deste ponto) não decide nada: nem "sessão terminou", nem contexto, nem envio.
    if ((confirmada.estado === 'falha' && !fimConfirmado(confirmada)) || cruzouTroca(confirmada))
        return { ok: false, erro: 'Não foi possível confirmar a sessão. Tente novamente.', senhaIncorreta: false };
    const inicial: InfoSessao = confirmada.estado === 'valida' ? confirmada.info : {};
    if (!inicial.data?.usuarioId) {
        // Fim da sessão vigente (a resposta que cruzou uma troca já saiu acima): a busca guardada na aba já saiu em
        // travarNoFim; a tela segue como está, com o aviso.
        return { ok: false, erro: 'Sua sessão terminou. Entre novamente.', senhaIncorreta: false };
    }
    if (!registrarContextoEmpresa(inicial.data.sessaoId!, empresaDe(inicial)))
        return { ok: false, erro: 'A empresa ou a sessão mudou. Atualizando a página.', senhaIncorreta: false };
    sessaoValida();
    iniciarRenovacaoDeSessao();
    let res: Response;
    try {
        res = await adminFetch('/api/admin/autenticacao', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ acao: 'reautenticar', senha }) }, AVISO_RENOVACAO_EM_VERIFICACAO);
    }
    catch (erro) {
        cancelarRenovacaoDeSessao();
        return { ok: false, erro: erro instanceof Error ? erro.message : 'Falha de conexão. Tente novamente.', senhaIncorreta: false };
    }
    let corpo: { ok?: boolean; erro?: string; data?: { renovacao?: { anterior: string; atual: string } | null } } | null;
    let situacao: Situacao;
    try {
        corpo = await lerCorpoOuNulo(res);
        situacao = { ok: res.ok, status: res.status };
    }
    catch (erro) {
        cancelarRenovacaoDeSessao();
        return { ok: false, erro: (erro as Error).message, senhaIncorreta: false };
    }
    if (!situacao.ok || !corpo?.ok) {
        cancelarRenovacaoDeSessao();
        return { ok: false, erro: situacao.status === 401 ? 'Senha incorreta.' : (corpo?.erro ?? `Não foi possível confirmar a senha (HTTP ${situacao.status}).`), senhaIncorreta: situacao.status === 401 };
    }
    return confirmarRenovacao(corpo.data?.renovacao);
}

/** Conclui uma renovação devolvida pelo servidor (reautenticação ou troca de senha). */
export async function confirmarRenovacao(renovacao: { anterior: string; atual: string } | null | undefined): Promise<ResultadoReautenticacao> {
    const marca = marcaDaSessao();
    const aindaValida = () => !sessaoObsoletaDesde(marca) && !saidaDaSessaoEmAndamento();
    const confirmada = travarNoFim(await confirmarSessao());
    // Confirmação indisponível não prova divergência: a decisão da troca de host vem antes do descarte, sem repetir o POST.
    // A renovação pendente é cancelada: se a sessão voltar diferente, ela cai na regra normal de contexto mudou.
    // 2ª revisão do merge (c72b9251, P2): resposta que cruzou uma troca desta página não conclui nem recusa a renovação;
    // o resultado fica em verificação, como na confirmação indisponível, e a própria troca decide a página.
    // 3ª revisão (855e8df8, P2): falha decidida localmente (troca sem resultado no prazo, releitura que cruzou outra
    // troca) também não prova nada: a senha já foi aceita, o resultado fica em verificação, sem repetir o POST.
    let manter = enderecoFinal() || cruzouTroca(confirmada) || falhaLocal(confirmada);
    if (!manter && falhaDoServidor(confirmada)) {
        const decisao = await decidirFalhaSessao({ tipo: tipoDaFalha(confirmada.status), telaCarregada: true, aindaValida });
        manter = enderecoFinal() || decisao !== 'COMO_HOJE';
    }
    if (manter) {
        cancelarRenovacaoDeSessao();
        registrarResultadoNaTela(AVISO_RENOVACAO_EM_VERIFICACAO);
        return { ok: false, erro: AVISO_RENOVACAO_EM_VERIFICACAO, senhaIncorreta: false };
    }
    const depois = confirmada.estado === 'valida' ? confirmada.info : null;
    if (!concluirRenovacaoDeSessao(renovacao, depois?.data?.sessaoId ?? null, depois ? empresaDe(depois) : null))
        return { ok: false, erro: 'A sessão mudou de forma inesperada. Atualizando a página.', senhaIncorreta: false };
    sessaoValida();
    return { ok: true };
}

export { iniciarRenovacaoDeSessao, cancelarRenovacaoDeSessao };

const ENDERECO_MUDOU_NADA_ALTERADO = 'Este sistema mudou de endereço. Nada foi alterado. Atualize a página.';

/** Mensagem da escrita impedida antes do envio porque a troca de empresa desta página está em curso. */
export const AVISO_ESCRITA_NAO_ENVIADA_NA_TROCA = 'A empresa ativa mudou antes do envio. Nada foi enviado nem salvo; confira e refaça, se ainda for preciso.';

/**
 * Troca da empresa ativa desta página (AdminShell). A proteção contra respostas da sessão anterior tem início e fim
 * definidos: começa DEPOIS de confirmar a sessão atual (uma sessão já inválida antes da troca segue a regra normal e
 * vai ao login) e termina quando a resposta do POST chega (com sucesso ou não). Leituras que saíram antes ou durante
 * esse intervalo continuam marcadas (marcaDaSessao); as que saem depois seguem a regra normal, mesmo que a navegação
 * de descarte seja cancelada (aviso de alterações não salvas). Nada é repetido.
 */
export async function trocarEmpresaAtiva(empresaId: string): Promise<Response> {
    if (enderecoFinal()) throw Error(ENDERECO_MUDOU_NADA_ALTERADO);
    const previa = travarNoFim(await confirmarSessao());
    if (enderecoFinal()) throw Error(ENDERECO_MUDOU_NADA_ALTERADO);
    // 2ª revisão do merge (c72b9251, P2): qualquer resposta que cruzou outra troca desta página (obsoleta, 401 antigo, ou
    // válida/encerrada cuja marca envelheceu na volta do await) é rejeitada antes do login e do registro de contexto.
    if ((previa.estado === 'falha' && !fimConfirmado(previa)) || cruzouTroca(previa))
        throw Error('Não foi possível confirmar a sessão. Nada foi alterado; tente novamente.');
    if (fimConfirmado(previa) || previa.estado !== 'valida' || !previa.info.data?.usuarioId) {
        // A busca guardada na aba já saiu em travarNoFim.
        if (!saidaDaSessaoEmAndamento())
            window.location.assign(loginDestaPagina());
        throw Error('Faça login para continuar.');
    }
    const info = previa.estado === 'valida' ? previa.info : {} as InfoSessao;
    if (!registrarContextoEmpresa(info.data!.sessaoId!, empresaDe(info)))
        throw Error('A empresa ou a sessão mudou. Atualizando a página.');
    sessaoValida();
    const headers = new Headers({ 'Content-Type': 'application/json' });
    headers.set('x-kidmais-sessao', info.data!.sessaoId!);
    headers.set('x-csrf-token', info.data!.csrf ?? '');
    // Sair já começou (durante a confirmação prévia): nenhuma sessão nova é criada. Daqui até o envio não há espera.
    if (saidaDaSessaoEmAndamento())
        throw Error('Saindo da sessão. Nada foi alterado.');
    iniciarTrocaDeEmpresa();
    const envio = novoEnvio();
    let resposta: Response;
    try {
        resposta = await fetch('/api/admin/autenticacao', { method: 'POST', headers, cache: 'no-store', body: JSON.stringify({ acao: 'selecionar-empresa', empresaId }) });
    }
    catch {
        envio.anotar(AVISO_RESULTADO_INCERTO);
        throw Error('Não foi possível confirmar a troca de empresa. Atualize a página antes de continuar.');
    }
    finally {
        // A resposta chegou (cookies novos, se houver, já aplicados) ou não vai chegar: a janela da troca termina aqui.
        encerrarTrocaDeEmpresa();
    }
    // Estado final com a resposta na mão: resultado real, e nem o login nem o descarte (nem o de quem chamou) acontecem.
    const situacao = await situacaoDaResposta('escrita', resposta);
    // 401 da troca: a sessão já não valia (fim real, não resposta antiga). A busca sai antes do estado final, que preserva a
    // tela e o resultado, mas não a busca (rodada 12).
    if (resposta.status === 401) encerrarBuscasDaAba();
    pararSeEnderecoFinal('escrita', situacao);
    if (resposta.status === 401) {
        if (!saidaDaSessaoEmAndamento())
            window.location.assign(loginDestaPagina());
        throw Error('Faça login para continuar.');
    }
    if (resposta.status === 409) {
        const corpo = await resposta.clone().json().catch(() => null) as { codigo?: string } | null;
        pararSeEnderecoFinal('escrita', situacao);
        if (corpo?.codigo === 'AUTENTICACAO_ADMINISTRATIVA') {
            reiniciarContextoEmpresa('A empresa ativa ou a sessão mudou antes de a operação ser processada. Nada foi alterado.');
            throw Error('A empresa ou a sessão mudou. Nada foi alterado.');
        }
    }
    envio.anotar(avisoEmVerificacao('escrita', situacao, AVISO_ULTIMA_ESCRITA_CONCLUIDA));
    return protegerResposta('escrita', resposta, situacao, AVISO_ULTIMA_ESCRITA_CONCLUIDA, envio.ehUltimo);
}

