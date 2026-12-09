import type { ResumoReserva } from '@/lib/contratos/reservas/situacao';
import styles from './contratos-ux.module.css';

/** F4b (21.5): prazo da reserva do horário na lista de contratos e na ficha da cliente, com o selo de véspera. */
export function LinhaReserva({ r }: { r: ResumoReserva }) {
    return <span className={r.vencida ? styles.alertaTexto : styles.discreto} data-testid="reserva-horario" data-vencida={r.vencida || undefined}>
        {r.texto}{r.selo && <> <span className={styles.chipAlerta}>{r.selo}</span></>}
    </span>;
}
