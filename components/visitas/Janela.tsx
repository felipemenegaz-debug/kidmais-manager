'use client';

import { useEffect, useId, useRef, type FormEvent, type ReactNode } from 'react';
import { horaCurta, porDia, diaCurto, semana } from './textos';
import type { Horario } from '@/lib/visitas/regras';
import styles from './visitas.module.css';

/** Janela das visitas: abre ao montar, Esc fecha (menos durante a gravação) e o foco volta ao botão que abriu. */
export function Janela({ titulo, ocupada = false, aoFechar, aoEnviar, children }: { titulo: string; ocupada?: boolean; aoFechar: () => void; aoEnviar: () => void; children: ReactNode }) {
  const caixa = useRef<HTMLDialogElement>(null), montada = useRef(false), id = useId();
  useEffect(() => {
    const origem = document.activeElement as HTMLElement | null, d = caixa.current;
    montada.current = true; d?.showModal();
    return () => { montada.current = false; d?.close(); if (origem?.isConnected) origem.focus(); };
  }, []);
  // O navegador pode fechar sozinho (Esc duas vezes): a tela acompanha, ou reabre se ainda está gravando.
  const fechouSozinha = () => { if (!montada.current || caixa.current?.open) return; if (ocupada) caixa.current?.showModal(); else aoFechar(); };
  return <dialog ref={caixa} className={styles.dialogo} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); if (!ocupada) aoFechar(); }} onClose={fechouSozinha}>
    <form onSubmit={(e: FormEvent) => { e.preventDefault(); if (!ocupada) aoEnviar(); }}>
      <h2 id={id}>{titulo}</h2>
      {children}
    </form>
  </dialog>;
}

export const chaveDoHorario = (h: Pick<Horario, 'data' | 'inicio'>) => `${h.data} ${h.inicio}`;

/** Horários livres por dia, de escolha única. Opções à vista em vez de lista nativa: a lista não abria em algumas máquinas. */
export function EscolherHorario({ livres, valor, aoMudar, desativado }: { livres: Horario[]; valor: string; aoMudar: (chave: string) => void; desativado: boolean }) {
  const nome = useId();
  return <fieldset className={styles.horarios} disabled={desativado}>
    <legend>Horário</legend>
    <div className={styles.rolagem}>{porDia(livres).map(([dia, horas]) => <div key={dia} className={styles.diaLivre}>
      <span>{semana(dia)}, {diaCurto(dia)}</span>
      <div>{horas.map((h) => <label key={h.inicio} className={styles.hora}>
        <input type="radio" name={nome} required value={chaveDoHorario(h)} checked={valor === chaveDoHorario(h)} onChange={() => aoMudar(chaveDoHorario(h))} aria-label={`${semana(dia)}, ${diaCurto(dia)}, ${horaCurta(h.inicio)}`} />
        <span aria-hidden="true">{horaCurta(h.inicio)}</span></label>)}</div>
    </div>)}</div>
  </fieldset>;
}
