'use client';
import { dialogo } from '@/components/JanelaConfirmacao';
import type { SituacaoHorario } from '@/lib/contratos/reservas/situacao';
import styles from './contratos-ux.module.css';

const TEXTO_RENOVAR = 'O horário fica reservado por mais 3 dias, contados a partir de agora, se ainda estiver livre.';

type Enviar =(body: Record<string, unknown>, url: string) => Promise<{ ok: boolean }>;

/**
 * F4b (21.5): linha do horário reservado na faixa "Contrato em preparação", com Renovar, Soltar e Reservar horário.
 * Quem decide os botões é o servidor (`situacaoHorario`): aqui só se mostra o que veio e se pede confirmação ao soltar.
 */
export function HorarioDoContrato({ horario, busy, enviar }: { horario: SituacaoHorario; busy: boolean; enviar: Enviar }) {
    const { renovar, soltar, reservar } = horario.acoes;
    const url = (versaoId: string) => `/api/admin/contratos/versoes/${versaoId}`;
    return <div data-testid="horario-contrato" data-horario={horario.tipo}>
        <p className={horario.alerta ? styles.alertaAgenda : styles.discreto}>
            {horario.frase}
            {horario.selo && <> <span className={styles.chipAlerta}>{horario.selo}</span></>}
        </p>
        {/* F4b r11 (Fable P3): um parágrafo por motivo. */}
        {(horario.detalhes ?? (horario.detalhe ? [horario.detalhe] : [])).map(texto =>
            <p key={texto} className={styles.discreto}>{texto}</p>)}
        {(renovar || soltar || reservar) && <div className={styles.actions}>
            {renovar && <button type="button" disabled={busy}
                onClick={evento => { const gatilho = evento.currentTarget; void (async () => {
                    if (!await dialogo.confirmar('Renovar a reserva', TEXTO_RENOVAR, undefined, gatilho)) return;
                    await enviar({ acao: 'renovar_reserva', reservaId: renovar.reservaId, versaoId: renovar.versaoId }, url(renovar.versaoId));
                })(); }}>
                Renovar a reserva</button>}
            {reservar && <button type="button" disabled={busy}
                onClick={() => void enviar({ acao: 'reservar_horario', ultimaReservaId: reservar.ultimaReservaId, chaveIdempotencia: crypto.randomUUID() }, url(reservar.versaoId))}>
                Reservar horário</button>}
            {soltar && <button type="button" disabled={busy}
                onClick={evento => { const gatilho = evento.currentTarget; void (async () => {
                    if (!await dialogo.confirmar('Soltar o horário', soltar.aviso, undefined, gatilho)) return;
                    await enviar({ acao: 'soltar_reserva', reservaId: soltar.reservaId, versaoId: soltar.versaoId }, url(soltar.versaoId));
                })(); }}>
                Soltar o horário</button>}
        </div>}
    </div>;
}
