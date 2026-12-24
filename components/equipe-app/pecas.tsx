import type { ReactNode } from 'react';
import e from './AppEquipe.module.css';

/** Peças visuais do aplicativo do freelancer. */
const TRACO = {
  convite: <><path d="M3 6h18v12H3z" /><path d="m3 7 9 7 9-7" /></>,
  agenda: <path d="M4 5h16v16H4zM4 10h16M8 3v4M16 3v4" />,
  historico: <><circle cx="12" cy="12" r="8" /><path d="M12 8v4l3 2" /></>,
  perfil: <><circle cx="12" cy="8" r="4" /><path d="M4 21c1-4 4-6 8-6s7 2 8 6" /></>,
  volta: <path d="m15 5-7 7 7 7" />,
};
export function Icone({ nome }: { nome: keyof typeof TRACO }) {
  return <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{TRACO[nome]}</svg>;
}
/** Botão de reler, no topo. A hora aparece ao lado depois de uma leitura pedida pela pessoa. */
export function Atualizar({ lendo, lidoAs, aoTocar }: { lendo: boolean; lidoAs: string; aoTocar: () => void }) {
  return <div className={e.atualizar}><span className={e.nota} role="status">{lidoAs && `Atualizado às ${lidoAs}`}</span>
    <button type="button" className={e.voltar} aria-disabled={lendo} onClick={() => { if (!lendo) aoTocar(); }}>{lendo ? 'Atualizando…' : 'Atualizar'}</button></div>;
}
export function Topo({ titulo, sub, voltar, acao }: { titulo: string; sub?: string; voltar?: () => void; acao?: ReactNode }) {
  return <header className={e.topo}>
    <div className={e.marca}>{voltar
      ? <button type="button" className={e.voltar} onClick={voltar}><Icone nome="volta" />Voltar</button>
      // eslint-disable-next-line @next/next/no-img-element -- imagem local pequena, já no tamanho de uso
      : <img src="/assets/iafest/logotipo-painel.png" alt="iA.Fest" />}{acao}</div>
    <h1 tabIndex={-1}>{titulo}</h1>{sub && <p className={e.sub}>{sub}</p>}
  </header>;
}
export function Dado({ nome, children }: { nome: string; children: ReactNode }) { return <div><dt>{nome}</dt><dd>{children}</dd></div>; }
export function Campo({ nome, id, ...p }: { nome: string; id: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return <div className={e.campo}><label htmlFor={id}>{nome}</label><input id={id} name={id} {...p} /></div>;
}
