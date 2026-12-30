'use client';

import { useRef, type ReactNode } from 'react';
import styles from './precos-quantidade.module.css';

/**
 * Quadro "Preencher preços automaticamente" (Felipe, 30/12/2026), igual nas quantidades cheias e na tabela por horário.
 * Fica sempre acima da lista. Preencher só toca nos preços vazios; Recalcular refaz tudo a partir do primeiro preço, e
 * por isso o Desfazer aparece logo depois. Nada vale até salvar o pacote.
 */
export function PreencherPrecos({ somar, onSomar, cada, vazios, aRecalcular, recalcular, dica, escolha, onPreencher, onRecalcular, onDesfazer }: {
  somar: string;
  onSomar: (texto: string) => void;
  /** Depois do valor: "a cada 10 convidados" ou "a cada faixa de convidados". */
  cada: ReactNode;
  vazios: number;
  aRecalcular: number;
  recalcular: string;
  dica: string | null;
  escolha?: ReactNode;
  onPreencher: () => void;
  onRecalcular: () => void;
  onDesfazer: (() => void) | null;
}) {
  const campo = useRef<HTMLInputElement>(null);
  // O Desfazer some ao ser usado: o foco volta para o valor a somar, não para o começo da página.
  return <div className={styles.completar} data-completar-precos>
    <strong>Preencher preços automaticamente</strong>
    <p>{escolha}Somar R$
      <input ref={campo} className={styles.inline} inputMode="decimal" aria-label="Valor a somar" placeholder="0,00" value={somar}
        onChange={(e) => onSomar(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} />
      {cada}.</p>
    <p className={styles.fraco}>“Preencher” completa só os preços vazios. “{recalcular}” refaz os outros a partir do primeiro preço.</p>
    <div className={styles.acoesCompletar}>
      <button type="button" onClick={onPreencher} disabled={vazios === 0}>{vazios > 0 ? `Preencher ${vazios} ${vazios === 1 ? 'preço vazio' : 'preços vazios'}` : 'Preencher vazios'}</button>
      <button type="button" onClick={onRecalcular} disabled={aRecalcular === 0}>{recalcular}</button>
      {onDesfazer && <button type="button" onClick={() => { onDesfazer(); campo.current?.focus(); }}>Desfazer</button>}
    </div>
    <p className={styles.fraco} role="status">{onDesfazer ? 'Preços preenchidos. Confira e salve o pacote para valer.' : dica}</p>
  </div>;
}
