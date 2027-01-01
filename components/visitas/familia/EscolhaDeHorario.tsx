'use client';

import { useRef, useState, type ReactNode } from 'react';
import type { Horario } from '@/lib/visitas/regras';
import { diaBr, horaCurta, porDia, semana } from '../textos';
import { diasDoMes, nomeDoMes, outroMes } from './textos-familia';
import styles from './familia.module.css';

const SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

/** Calendário e horários livres. A escolha fica com quem usa; `children` aparece depois de escolher o horário. `relendo`: os horários do dia esperam a lista nova. */
export function EscolhaDeHorario({ horarios, duracaoMin, nome, escolhido, aoEscolher, relendo = false, children }: { horarios: Horario[]; duracaoMin: number; nome: string; escolhido: Horario | null; aoEscolher: (h: Horario | null) => void; relendo?: boolean; children?: ReactNode }) {
  const dias = new Map(porDia(horarios)), primeiro = horarios[0]?.data ?? '', ultimo = horarios.at(-1)?.data ?? '';
  const [aberto, setAberto] = useState<{ mes: string; dia: string | null }>({ mes: (escolhido?.data ?? primeiro).slice(0, 7), dia: escolhido?.data ?? null });
  const horas = useRef<HTMLElement>(null);
  // O dia aberto pode ter ficado sem horário depois de reler.
  const dia = aberto.dia && dias.has(aberto.dia) ? aberto.dia : null, doDia = dia ? dias.get(dia)! : [];
  const mes = aberto.mes < primeiro.slice(0, 7) ? primeiro.slice(0, 7) : aberto.mes > ultimo.slice(0, 7) ? ultimo.slice(0, 7) : aberto.mes;
  const abrir = (d: string) => {
    setAberto({ mes: d.slice(0, 7), dia: d }); if (d !== dia) aoEscolher(null);
    // No celular os horários ficam abaixo do calendário.
    requestAnimationFrame(() => horas.current?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }));
  };
  return <div className={styles.dois}>
    <section className={styles.cartao} aria-labelledby="visita-dia">
      <div className={styles.passo}><span aria-hidden="true">1</span><div><h2 id="visita-dia">Escolha o dia</h2><p>Em verde, os dias com horário livre.</p></div></div>
      <div className={styles.mes}>
        <button type="button" aria-label="Mês anterior" disabled={mes <= primeiro.slice(0, 7)} onClick={() => setAberto((a) => ({ ...a, mes: outroMes(mes, -1) }))}>←</button>
        <strong aria-live="polite">{nomeDoMes(mes)}</strong>
        <button type="button" aria-label="Próximo mês" disabled={mes >= ultimo.slice(0, 7)} onClick={() => setAberto((a) => ({ ...a, mes: outroMes(mes, 1) }))}>→</button>
      </div>
      <div className={styles.semana} aria-hidden="true">{SEMANA.map((s) => <span key={s}>{s}</span>)}</div>
      <div className={styles.dias}>{diasDoMes(mes).map((d, i) => {
        if (!d) return <span key={`v${i}`} />;
        const n = dias.get(d)?.length ?? 0;
        return <button key={d} type="button" className={n ? styles.livre : undefined} disabled={!n} aria-pressed={d === dia} aria-label={`${semana(d)}, ${diaBr(d)}, ${n ? `${n} ${n > 1 ? 'horários' : 'horário'}` : 'sem horário'}`} onClick={() => abrir(d)}>
          {Number(d.slice(8))}{n > 0 && <i aria-hidden="true">✓</i>}</button>;
      })}</div>
    </section>
    <section className={styles.cartao} ref={horas} aria-labelledby="visita-hora">
      <div className={styles.passo}><span aria-hidden="true">2</span><div aria-live="polite"><h2 id="visita-hora">{dia ? `${semana(dia)}, ${diaBr(dia)}` : 'Escolha o horário'}</h2><p>{dia ? `A ${nome} dura cerca de ${duracaoMin} minutos.` : 'Os horários do dia aparecem aqui.'}</p></div></div>
      {dia && <div className={styles.horas} role="group" aria-label="Horários">{doDia.map((h) =>
        <button key={h.inicio} type="button" disabled={relendo} aria-pressed={escolhido?.data === h.data && escolhido.inicio === h.inicio} onClick={() => aoEscolher(h)}>{horaCurta(h.inicio)}</button>)}</div>}
      {escolhido && children}
    </section>
  </div>;
}
