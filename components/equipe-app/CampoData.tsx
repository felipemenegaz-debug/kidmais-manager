import { useState } from 'react';
import { aoDigitar, comBarras, dataDigitada, dataParaTela } from '@/lib/equipe-app/data-digitada';
import e from './AppEquipe.module.css';
import { Icone } from './pecas';

const CONFIRA = 'Confira a data: dia, mês e ano, como 05/09/1998.';
/** Data que se digita (dia, mês e ano) ou se escolhe no calendário do celular. `valor` e `aoMudar` usam a data em ISO; incompleta = ''. */
export function CampoData({ nome, id, valor, hoje, aoMudar, erroId, ...p }: { nome: string; id: string; valor: string; hoje: string; aoMudar: (iso: string) => void; erroId?: string; autoComplete?: string }) {
  const [texto, setTexto] = useState(() => dataParaTela(valor)), [conferir, setConferir] = useState(false), [completou, setCompletou] = useState(!!valor);
  const errada = conferir && !!texto && !valor, avisos = [errada && `${id}-aviso`, erroId].filter(Boolean).join(' ');
  function ficar(t: string, confere: boolean) { setTexto(t); setConferir(confere); aoMudar(dataDigitada(t, hoje)); }
  function digitar(v: string) { const t = aoDigitar(v, texto); setCompletou(!!t && (completou || t.length === 10)); ficar(t, t.length === 10); }
  // Data que já esteve completa e perdeu um número não é completada com zero: viraria outra data. A pessoa confere.
  function sair() { ficar(completou ? texto : comBarras(texto), true); }
  return <div className={e.campo}><label htmlFor={id}>{nome}</label>
    <div className={e.data}>
      <input {...p} id={id} name={id} type="text" inputMode="numeric" placeholder="dd/mm/aaaa" maxLength={10} required ref={el => { el?.setCustomValidity(texto && !valor ? CONFIRA : ''); }}
        value={texto} aria-invalid={errada || !!erroId || undefined} aria-describedby={avisos || undefined} onChange={ev => digitar(ev.target.value)} onBlur={sair} />
      <span className={e.calendario}><Icone nome="agenda" />
        <input type="date" aria-label={`${nome}: escolher no calendário`} min="1900-01-01" max={hoje} value={valor}
          onChange={ev => { setCompletou(!!ev.target.value); ficar(dataParaTela(ev.target.value), true); }} /></span>
    </div>
    {errada && <p className={e.nota} role="alert" id={`${id}-aviso`}>{CONFIRA}</p>}
  </div>;
}
