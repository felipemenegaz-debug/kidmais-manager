'use client';

/**
 * Uso da página pela pessoa (saída por falta de uso, 22/12/2026). Uso é clicar, tocar, digitar ou rolar com a mão, e abrir
 * a página. `scroll`, foco e movimento do mouse não contam: acontecem sem ninguém. A hora do último uso vale para todas
 * as abas (localStorage guarda só a hora); sem armazenamento, vale a da própria aba.
 * Só marca leituras e decide o aviso (components/admin/AvisoSemUso.tsx). Quem encerra a sessão é o servidor
 * (lib/autenticacao/vigencia.ts); a marca nunca prolonga nada.
 */
export const CABECALHO_SEM_USO = 'x-kidmais-sem-uso';
/** Leitura feita este tempo depois do último uso não conta como atividade no servidor. */
export const LEITURA_SEM_USO_MS = 60_000;
export const AVISO_SEM_USO_MS = 28 * 60_000;
/** Mesmo prazo do servidor. */
export const FIM_SEM_USO_MS = 30 * 60_000;
export const CHAVE_DO_USO = 'kidmais-ultimo-uso';
const GRAVACAO_MINIMA_MS = 5_000;

let ultimoUso = Date.now();
let gravadoEm: number | null = null;
/** Último texto lido ou gravado: cada valor de outra aba é considerado uma vez só. */
let textoVisto: string | null = null;
/** Passou do prazo com o aviso na página: o uso comum desta aba deixa de contar, mesmo que o relógio volte. */
let encerrada = false;
const ouvintes = new Set<() => void>();
const avisar = () => { for (const ouvinte of [...ouvintes]) ouvinte(); };

/** Hora no futuro (relógio atrasado depois do uso) conta como agora. */
function tempoSemUso() {
    const agora = Date.now();
    if (ultimoUso > agora) ultimoUso = agora;
    return agora - ultimoUso;
}

function marcarUso() {
    ultimoUso = Date.now();
    if (gravadoEm !== null && Math.abs(ultimoUso - gravadoEm) < GRAVACAO_MINIMA_MS) return;
    gravadoEm = ultimoUso;
    try {
        localStorage.setItem(CHAVE_DO_USO, String(ultimoUso));
        textoVisto = String(ultimoUso);
    }
    catch { /* sem armazenamento: vale só esta aba */ }
}

/** Lê direto do armazenamento: aba suspensa ou restaurada pode ter perdido o evento `storage`. */
function lerOutrasAbas() {
    let texto: string | null = null;
    try { texto = localStorage.getItem(CHAVE_DO_USO); } catch { /* sem armazenamento */ }
    if (texto === null || texto === textoVisto) return;
    textoVisto = texto;
    const hora = Number(texto);
    if (!Number.isFinite(hora) || hora <= 0) return;
    tempoSemUso(); // acerta a hora desta aba antes de comparar
    const uso = Math.min(hora, Date.now());
    if (uso <= ultimoUso) return;
    ultimoUso = uso;
    if (tempoSemUso() < FIM_SEM_USO_MS) encerrada = false;
}

function conferir() {
    lerOutrasAbas();
    if (ouvintes.size > 0 && tempoSemUso() >= FIM_SEM_USO_MS) encerrada = true;
}

function aoUsar(evento: Event) {
    if (!evento.isTrusted) return;
    // Computador que acorda: o prazo é conferido antes, para o primeiro toque não valer como uso.
    conferir();
    if (!encerrada) marcarUso();
    avisar();
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    marcarUso();
    // Captura: conta mesmo quando a tela interrompe o evento.
    for (const tipo of ['pointerdown', 'keydown', 'wheel', 'touchmove'])
        window.addEventListener(tipo, aoUsar, { capture: true, passive: true });
    window.addEventListener('storage', (e) => {
        if (e.key !== CHAVE_DO_USO) return;
        conferir();
        avisar();
    });
}

/** true quando a leitura que sai agora não deve contar como atividade. */
export function leituraSemUso() {
    conferir();
    return encerrada || tempoSemUso() >= LEITURA_SEM_USO_MS;
}

/** Cabeçalho da leitura (GET/HEAD) que sai agora; vazio com a página em uso. */
export function cabecalhoDaLeitura(): Record<string, string> {
    return leituraSemUso() ? { [CABECALHO_SEM_USO]: '1' } : {};
}

export type FaseDoUso = 'em-uso' | 'aviso' | 'encerrada';

export function situacaoDoUso(): { fase: FaseDoUso; restanteMs: number } {
    conferir();
    const decorrido = tempoSemUso();
    if (encerrada || decorrido >= FIM_SEM_USO_MS) return { fase: 'encerrada', restanteMs: 0 };
    return { fase: decorrido >= AVISO_SEM_USO_MS ? 'aviso' : 'em-uso', restanteMs: FIM_SEM_USO_MS - decorrido };
}

/** Botão "Continuar": o único uso desta aba que vale depois do prazo. */
export function registrarUso() {
    encerrada = false;
    marcarUso();
    avisar();
}

/** "Continuar" sem a sessão confirmada: a página segue encerrada. Sem o aviso na página, nada a manter. */
export function manterEncerrada() {
    if (ouvintes.size > 0) encerrada = true;
}

/** O aviso está na página. Sem ele (login, por exemplo), o uso comum volta a contar em qualquer prazo. */
export function acompanharUso(ouvinte: () => void) {
    ouvintes.add(ouvinte);
    return () => {
        ouvintes.delete(ouvinte);
        if (ouvintes.size === 0) encerrada = false;
    };
}
