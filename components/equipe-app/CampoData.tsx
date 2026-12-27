import { useState } from 'react';
import { comBarras, dataDigitada, dataParaTela } from '@/lib/equipe-app/data-digitada';
import e from './AppEquipe.module.css';
import { Icone } from './pecas';

/** Data que se digita (dia, mês e ano) ou se escolhe no calendário do celular. `valor` e `aoMudar` usam a data em ISO; incompleta = ''. */
export function CampoData({ nome, id, valor, hoje, aoMudar, erroId, ...p }: { nome: string; id: string; valor: string; hoje: string; aoMudar: (iso: string) => void; erroId?: string; autoComplete?: string }) {
  const [texto, setTexto] = useState(() => dataParaTela(valor)), [conferir, setConferir] = useState(false);
  const errada = conferir && !!texto && !valor, avisos = [errada && `${id}-aviso`, erroId].filter(Boolean).join(' ');
  function digitar(v: string) { const t = comBarras(v); setTexto(t); setConferir(t.length === 10); aoMudar(dataDigitada(t, hoje)); }
  return <div className={e.campo}><label htmlFor={id}>{nome}</label>
    <div className={e.data}>
      <input {...p} id={id} name={id} type="text" inputMode="numeric" placeholder="dd/mm/aaaa" maxLength={10} pattern="\d{2}/\d{2}/\d{4}" title="Dia, mês e ano, como 05/09/1998" required
        value={texto} aria-invalid={errada || !!erroId || undefined} aria-describedby={avisos || undefined} onChange={ev => digitar(ev.target.value)} onBlur={() => setConferir(true)} />
      <span className={e.calendario}><Icone nome="agenda" />
        <input type="date" aria-label={`${nome}: escolher no calendário`} min="1900-01-01" max={hoje} value={valor}
          onChange={ev => { setTexto(dataParaTela(ev.target.value)); setConferir(false); aoMudar(ev.target.value); }} /></span>
    </div>
    {errada && <p className={e.nota} role="alert" id={`${id}-aviso`}>Confira a data: dia, mês e ano, como 05/09/1998.</p>}
  </div>;
}
