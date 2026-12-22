'use client';
import { enderecoFinal } from '../enderecos/cliente';

/**
 * Contexto de acesso da página (sessão + empresa ativa). Qualquer mudança descarta a página inteira (navegação
 * completa), EXCETO a renovação comprovada de sessão: depois de uma reautenticação ou troca de senha validadas, o
 * servidor devolve { anterior, atual } e esta página aceita a troca só se `anterior` for exatamente a sessão que ela
 * tinha, `atual` for a sessão que o servidor agora informa e a empresa continuar a mesma. Nenhuma outra troca de
 * sessão é aceita, nem na mesma empresa.
 */
let contexto: string | null = null;
let renovacaoEmCurso: { anterior: string } | null = null;
const AVISO = 'kidmais-aviso-contexto';

const sessaoDe = (valor: string | null) => (valor ?? '').split(':')[0] ?? '';
const empresaDe = (valor: string | null) => (valor ?? '').split(':')[1] ?? '';
const chave = (sessaoId: string, empresaId: string | null) => `${sessaoId}:${empresaId ?? ''}`;

/** Mudança aguardada durante uma renovação em curso: mesma empresa, sessão ainda não confirmada. Não recarrega. */
function aguardandoRenovacao(empresaId: string | null) {
    return renovacaoEmCurso !== null && sessaoDe(contexto) === renovacaoEmCurso.anterior && empresaDe(contexto) === (empresaId ?? '');
}

/** Sessão e empresa confirmadas para esta página (`sessao:empresa`); null antes da primeira confirmação. */
export function contextoDaPagina() {
    return contexto;
}

/**
 * Prefixo das buscas guardadas na aba (lib/http/busca-na-aba.ts). Elas são apagadas e BLOQUEADAS (nada lido nem gravado
 * até a página ser trocada) no início da saída, em todo descarte de contexto (troca de empresa, sessão diferente, outra
 * aba) e na confirmação do fim da sessão (expirada, revogada ou recusada); a tela de login apaga de novo ao abrir.
 * O bloqueio fecha a janela em que a tela continua interativa enquanto a saída ou a navegação não termina.
 */
export const PREFIXO_BUSCA_NA_ABA = 'kidmais-busca:';
let buscasBloqueadas = false;

export function buscasDaAbaBloqueadas() {
    return buscasBloqueadas;
}

/** Fim da sessão confirmado, saída iniciada ou contexto descartado: bloqueia e apaga as buscas desta aba. */
export function encerrarBuscasDaAba() {
    buscasBloqueadas = true;
    esquecerBuscasDaAba();
}

export function esquecerBuscasDaAba() {
    try {
        for (let i = sessionStorage.length - 1; i >= 0; i--) {
            const k = sessionStorage.key(i);
            if (k?.startsWith(PREFIXO_BUSCA_NA_ABA)) sessionStorage.removeItem(k);
        }
    }
    catch { /* sem armazenamento: nada guardado */ }
}

/** true quando a sessão/empresa informadas diferem das desta página (sem efeitos colaterais). */
export function contextoMudou(sessaoId: string, empresaId: string | null) {
    return contexto !== null && contexto !== chave(sessaoId, empresaId) && !aguardandoRenovacao(empresaId);
}

export function registrarContextoEmpresa(sessaoId: string, empresaId: string | null, aviso?: string, origem: OrigemAviso = 'descarte') {
    const novo = chave(sessaoId, empresaId);
    if (contexto !== null && contexto !== novo) {
        if (aguardandoRenovacao(empresaId))
            return false;
        reiniciarContextoEmpresa(aviso ?? 'A empresa ativa ou a sessão mudou. Os dados da tela anterior foram descartados.', undefined, aviso ? origem : 'descarte');
        return false;
    }
    contexto = novo;
    return true;
}

/** Marca o início de uma reautenticação/troca de senha desta página (a sessão atual é a "anterior"). */
export function iniciarRenovacaoDeSessao() {
    renovacaoEmCurso = contexto ? { anterior: sessaoDe(contexto) } : null;
}

/** true entre o início e o fim de uma renovação desta página: a sessão dela pode mudar a qualquer momento. */
export function renovacaoDeSessaoEmCurso() {
    return renovacaoEmCurso !== null;
}

export function cancelarRenovacaoDeSessao() {
    renovacaoEmCurso = null;
}

/**
 * Conclui a renovação. `renovacao` vem da resposta do servidor à reautenticação; `sessaoAtual`/`empresaAtual` vêm
 * de uma leitura da sessão feita logo depois. Qualquer divergência descarta a página.
 */
export function concluirRenovacaoDeSessao(renovacao: { anterior: string; atual: string } | null | undefined, sessaoAtual: string | null, empresaAtual: string | null) {
    const esperada = renovacaoEmCurso;
    renovacaoEmCurso = null;
    const valida = Boolean(renovacao && esperada && contexto !== null
        && renovacao.anterior === esperada.anterior && sessaoDe(contexto) === renovacao.anterior
        && sessaoAtual === renovacao.atual && empresaDe(contexto) === (empresaAtual ?? ''));
    if (!valida) {
        reiniciarContextoEmpresa('A sessão mudou de forma inesperada. Os dados da tela anterior foram descartados.');
        return false;
    }
    contexto = chave(renovacao!.atual, empresaAtual);
    return true;
}

/**
 * Origem do aviso: RESULTADO de uma escrita (concluída, incerta, recusada, nada enviado) ou DESCARTE (leitura descartada,
 * contexto trocado, outra aba). Nesta página, um descarte nunca apaga o resultado de uma escrita: se apagasse, a pessoa
 * não saberia que a operação foi concluída e poderia repeti-la. Resultados de escritas diferentes se somam; entre
 * descartes vale o primeiro (os seguintes costumam ser efeito da própria navegação, como pedidos abortados).
 * SAÍDA (components/admin/sair.ts) mantém a regra própria: o aviso dela é o único que vale.
 * Depois que a própria página iniciou o descarte (reiniciarContextoEmpresa, com ou sem aviso — por exemplo, a troca de
 * empresa), nenhum aviso de DESCARTE novo é guardado: falhas de pedidos da página antiga são efeito da navegação e não
 * podem aparecer numa tela seguinte. O resultado de uma escrita continua sendo guardado.
 */
export type OrigemAviso = 'escrita' | 'descarte' | 'saida';
let avisoDaPagina: { texto: string; origem: OrigemAviso } | null = null;
let descarteIniciado = false;

export function guardarAvisoDeContexto(texto: string, origem: OrigemAviso = 'descarte') {
    if (origem === 'descarte' && descarteIniciado)
        return;
    let final = texto;
    if (avisoDaPagina && origem !== 'saida') {
        if (origem === 'descarte' || avisoDaPagina.texto.includes(texto))
            return;
        if (avisoDaPagina.origem === 'escrita')
            final = `${avisoDaPagina.texto} ${texto}`;
    }
    avisoDaPagina = { texto: final.slice(0, 500), origem };
    try { sessionStorage.setItem(AVISO, avisoDaPagina.texto); } catch { /* sem armazenamento: o aviso se perde, os dados antigos não */ }
}

/** Lê e remove o aviso deixado antes de uma navegação de descarte (mostrado pela próxima tela). */
export function lerAvisoDeContexto() {
    try {
        avisoDaPagina = null;
        const texto = sessionStorage.getItem(AVISO);
        if (texto) sessionStorage.removeItem(AVISO);
        return texto;
    }
    catch {
        return null;
    }
}

let saidaDaSessao = false;

/** Saída da sessão iniciada nesta página (components/admin/sair.ts): ela mesma navega ao login no prazo. */
export function marcarSaidaDaSessao() {
    saidaDaSessao = true;
    encerrarBuscasDaAba();
}

/** true depois de a saída começar: respostas tardias não navegam nem deixam aviso por cima do resultado da saída. */
export function saidaDaSessaoEmAndamento() {
    return saidaDaSessao;
}

export function reiniciarContextoEmpresa(aviso?: string, destino?: string, origem: OrigemAviso = 'descarte') {
    if (saidaDaSessao) return;
    // A saída já bloqueou e apagou (marcarSaidaDaSessao). Daqui em diante, a busca guardada é da sessão/empresa que está
    // saindo, mesmo com a tela preservada pela troca de host.
    encerrarBuscasDaAba();
    // Ponto único do descarte: com a aba no estado final da troca de host, nenhum caminho, nem o sinal de outra aba, tira a
    // tela preservada. O resultado de uma escrita continua registrado.
    if (enderecoFinal()) {
        if (aviso && origem === 'escrita') guardarAvisoDeContexto(aviso, origem);
        return;
    }
    if (aviso) guardarAvisoDeContexto(aviso, origem);
    descarteIniciado = true;
    // Navegação completa descarta o Router Cache, estados React, conversas/rascunhos e pedidos da página antiga.
    // Nenhum dado de negócio é guardado no sinal entre abas nem no aviso.
    const alvo = destino ?? (window.location.pathname.startsWith('/desenvolvedor') ? '/desenvolvedor' : '/admin/dashboard');
    window.location.replace(alvo);
}

/**
 * Troca de empresa iniciada NESTA página (AdminShell): a sessão atual é revogada e outra é criada. Uma leitura da sessão
 * que saiu ANTES do início da troca, ou DURANTE ela (ainda com os cookies da sessão anterior), pode chegar dizendo
 * "sessão encerrada" — é a sessão anterior, não a nova. Essa resposta é obsoleta: não manda ao login (a própria troca
 * navega ao painel e descarta a página). Leituras que saem fora disso seguem a regra normal: sessão realmente
 * encerrada, expirada ou revogada → login. Troca recusada ou sem resposta encerra a janela (encerrarTrocaDeEmpresa).
 */
let trocasDeEmpresa = 0;
let trocaEmCurso = false;
let fimDaTroca: { promessa: Promise<void>; resolver: () => void } | null = null;

/** Marca o início de uma troca de empresa nesta página (antes do pedido ao servidor). */
export function iniciarTrocaDeEmpresa() {
    trocasDeEmpresa += 1;
    trocaEmCurso = true;
    if (!fimDaTroca) {
        let resolver!: () => void;
        const promessa = new Promise<void>((r) => { resolver = r; });
        fimDaTroca = { promessa, resolver };
    }
}

/** A resposta da troca chegou (cookies novos, se houver, já aplicados) ou não vai chegar: as leituras voltam à regra normal. */
export function encerrarTrocaDeEmpresa() {
    trocaEmCurso = false;
    fimDaTroca?.resolver();
    fimDaTroca = null;
}

/**
 * Promessa resolvida quando a troca em curso nesta página termina; null sem troca em curso. A saída
 * (components/admin/sair.ts) espera por ela: um logout enviado com os cookies da sessão anterior chegaria depois da
 * troca, receberia 401 e deixaria aberta a sessão criada pela troca.
 */
export function fimDaTrocaEmCurso(): Promise<void> | null {
    return fimDaTroca?.promessa ?? null;
}

export type MarcaDaSessao = { geracao: number; durante: boolean };

/** Marca do momento em que uma leitura da sessão sai; compare com sessaoObsoletaDesde quando a resposta chegar. */
export function marcaDaSessao(): MarcaDaSessao {
    return { geracao: trocasDeEmpresa, durante: trocaEmCurso };
}

/** true quando a leitura saiu durante uma troca, ou uma troca começou depois dela: a resposta é da sessão anterior. */
export function sessaoObsoletaDesde(marca: MarcaDaSessao) {
    return marca.durante || marca.geracao !== trocasDeEmpresa;
}
