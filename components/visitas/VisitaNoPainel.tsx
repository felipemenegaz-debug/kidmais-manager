import { NOMES, diaCurto, horaCurta, nomeDe, selo, visitasDoDia, type Visita } from './textos';
import styles from './visitas.module.css';

export { passoNoFunil, visitaDoCartao } from './textos';

export const SeloVisita = ({ visita }: { visita: Visita }) => { const s = selo(visita); return <span className={styles.selo} data-tom={s.tom}>{s.texto}</span>; };

/** Linha da visita no cartão do funil. A etapa não muda: ela continua vindo da proposta, do contrato e do sinal. */
export function linhaDaVisita(v: Visita) {
  return <span className={styles.noCartao} data-visita="">{NOMES[v.tipo]}: {diaCurto(v.data)}, {horaCurta(v.inicio)}<SeloVisita visita={v} /></span>;
}

type Classes = { painel: string; lista: string; linha: string };
/** Bloco da Agenda (função, não componente, como as propostas da data). Sem visita no dia, nada aparece. */
export function blocoVisitasDoDia(itens: Visita[], data: string, unidadeId: string | null, todas: boolean, classes: Classes) {
  const doDia = data ? visitasDoDia(itens, data, unidadeId, todas) : [];
  if (!doDia.length) return null;
  return <div className={classes.painel} data-visitas-do-dia="">
    <h3>Visitas neste dia</h3>
    <small>A visita aparece no dia e nunca ocupa horário de festa.</small>
    <div className={classes.lista}>{doDia.map(({ visita: v, inicio, fim, novo }) => <div key={`${v.id}-${novo}`} className={classes.linha}>
      <span>{inicio}–{fim} · {NOMES[v.tipo]}: {nomeDe(v)}</span>
      <b>{novo ? 'Novo horário, sem confirmar' : selo(v).texto} · <a href="/admin/visitas">Ver visitas</a></b>
    </div>)}</div>
  </div>;
}
