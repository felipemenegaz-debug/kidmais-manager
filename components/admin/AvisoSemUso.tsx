'use client';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { acompanharUso, registrarUso, situacaoDoUso, type FaseDoUso } from '@/lib/http/uso-da-pagina';
import styles from './AvisoSemUso.module.css';

/**
 * Espera entre soltar a tecla ou o botão e fechar. Fechar no próprio toque entregaria o resto do gesto à tela de baixo:
 * o clique cairia no que está sob o botão, e o Enter enviaria o formulário que recebe o foco de volta.
 */
const ESPERA_DO_GESTO_MS = 250;
/** Conferência sem resposta: o botão volta a funcionar. */
const PRAZO_DA_CONFERENCIA_MS = 15_000;

const segundosDe = (ms: number) => Math.ceil(ms / 1000);
const relogio = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/**
 * Aviso de falta de uso do painel: aos 28 minutos pergunta; aos 30 cobre a tela. Nunca faz logout: a leitura periódica do
 * AdminShell continua, e quem encerra a sessão é o servidor. `lerSessao` faz essa mesma leitura na hora e diz se a sessão
 * foi aceita; recusada, ela mesma leva ao login. `semMarca`: só essa leitura conta como atividade no servidor.
 */
export default function AvisoSemUso({ lerSessao }: { lerSessao: (semMarca: boolean) => Promise<boolean> }) {
    const titulo = useId();
    const descricao = useId();
    const [fase, setFase] = useState<FaseDoUso>(() => situacaoDoUso().fase);
    const [segundos, setSegundos] = useState(() => segundosDe(situacaoDoUso().restanteMs));
    const [conferindo, setConferindo] = useState(false);
    const [falhou, setFalhou] = useState(false);
    const dialogo = useRef<HTMLDialogElement>(null);
    const faseAtual = useRef<FaseDoUso>(fase);
    const conferindoAgora = useRef(false);
    const focoAnterior = useRef<HTMLElement | null>(null);
    const reavaliar = useRef<(() => void) | null>(null);

    useEffect(() => {
        let pressionado = false;
        let fechamento: number | undefined;
        const mudar = (nova: FaseDoUso) => { faseAtual.current = nova; setFase(nova); };
        const cancelarFechamento = () => { window.clearTimeout(fechamento); fechamento = undefined; };
        const fechar = () => {
            fechamento = undefined;
            if (pressionado || conferindoAgora.current || situacaoDoUso().fase !== 'em-uso') return;
            setFalhou(false);
            mudar('em-uso');
        };
        const avaliar = () => {
            const { fase: nova, restanteMs } = situacaoDoUso();
            if (nova === 'em-uso') {
                if (faseAtual.current !== 'em-uso' && fechamento === undefined) fechamento = window.setTimeout(fechar, ESPERA_DO_GESTO_MS);
                return;
            }
            cancelarFechamento();
            if (conferindoAgora.current) return;
            setSegundos(segundosDe(restanteMs));
            if (nova !== faseAtual.current) mudar(nova);
            // Outra janela aberta por cima depois do aviso o deixaria sem clique: ele volta ao topo.
            const d = dialogo.current;
            if (nova === 'encerrada' && d?.open && !d.contains(document.activeElement)) { d.close(); d.showModal(); }
        };
        const aoPressionar = () => { pressionado = true; };
        const aoSoltar = () => { pressionado = false; cancelarFechamento(); avaliar(); };
        const soltar = ['pointerup', 'pointercancel', 'keyup', 'blur'];
        const conferir = ['focus', 'pageshow'];
        const parar = acompanharUso(avaliar);
        const tique = window.setInterval(avaliar, 1000);
        for (const t of ['pointerdown', 'keydown']) window.addEventListener(t, aoPressionar, true);
        for (const t of soltar) window.addEventListener(t, aoSoltar, true);
        // Aba que volta a aparecer ou computador que acorda: o relógio do intervalo pode estar atrasado.
        for (const t of conferir) window.addEventListener(t, avaliar);
        document.addEventListener('visibilitychange', avaliar);
        reavaliar.current = avaliar;
        return () => {
            parar();
            reavaliar.current = null;
            window.clearInterval(tique);
            cancelarFechamento();
            for (const t of ['pointerdown', 'keydown']) window.removeEventListener(t, aoPressionar, true);
            for (const t of soltar) window.removeEventListener(t, aoSoltar, true);
            for (const t of conferir) window.removeEventListener(t, avaliar);
            document.removeEventListener('visibilitychange', avaliar);
        };
    }, []);

    useLayoutEffect(() => {
        const d = dialogo.current;
        if (!d) return;
        // Encerrada: além do fundo opaco, nada da tela fica visível, nem outra janela que se abra por cima.
        document.documentElement.classList.toggle(styles.coberto, fase === 'encerrada');
        if (fase !== 'em-uso') {
            if (d.open) return;
            focoAnterior.current ??= document.activeElement as HTMLElement | null;
            d.showModal();
            return;
        }
        if (d.open) d.close();
        const foco = focoAnterior.current;
        focoAnterior.current = null;
        if (foco?.isConnected && foco !== document.activeElement) foco.focus();
    }, [fase]);
    useLayoutEffect(() => () => document.documentElement.classList.remove(styles.coberto), []);

    async function continuar() {
        if (conferindoAgora.current) return;
        const estavaEncerrada = situacaoDoUso().fase === 'encerrada';
        conferindoAgora.current = true;
        setConferindo(true);
        setFalhou(false);
        // Encerrada: o uso só é registrado, nesta e nas outras abas, depois de a sessão ser aceita.
        if (!estavaEncerrada) registrarUso();
        let prazo: number | undefined;
        const aceita = await Promise.race([
            lerSessao(estavaEncerrada).catch(() => false),
            new Promise<boolean>((r) => { prazo = window.setTimeout(() => r(false), PRAZO_DA_CONFERENCIA_MS); }),
        ]);
        window.clearTimeout(prazo);
        conferindoAgora.current = false;
        if (!reavaliar.current) return;
        if (estavaEncerrada) { if (aceita) registrarUso(); else setFalhou(true); }
        setConferindo(false);
        reavaliar.current();
    }

    const encerrada = fase === 'encerrada';
    return <dialog ref={dialogo} className={styles.aviso} data-encerrada={encerrada} aria-labelledby={titulo} aria-describedby={descricao}
        onCancel={(e) => e.preventDefault()}
        onClose={() => { const d = dialogo.current; if (d && !d.open && faseAtual.current !== 'em-uso') d.showModal(); }}>
        {fase !== 'em-uso' && <div className={styles.conteudo}>
            <div aria-live="assertive"><h2 id={titulo}>{encerrada ? 'Sessão encerrada por falta de uso' : 'Você ainda está aí?'}</h2></div>
            {/* A contagem visível fica fora do leitor de tela, que recebe só o texto fixo. */}
            <p id={descricao}>{encerrada ? 'O painel ficou 30 minutos sem uso. Clique em Continuar para voltar. Se for preciso, você entrará de novo.' : 'O painel está sem uso. Por segurança, ele será fechado em menos de 2 minutos.'}</p>
            {!encerrada && <p className={styles.contagem} aria-hidden="true">{relogio(segundos)}</p>}
            {falhou && <p role="alert">Não foi possível confirmar a sessão. Tente de novo.</p>}
            <button type="button" aria-disabled={conferindo} onClick={() => void continuar()}>{conferindo ? 'Conferindo…' : 'Continuar'}</button>
        </div>}
    </dialog>;
}
