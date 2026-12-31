import Link from 'next/link';
import type { ReactNode } from 'react';
import { diaFalado, mesDoInstante, nomeDoMes, preverMes, viradaDoMes, type UsoDoMes } from '@/lib/whatsapp/atendimento/uso-mes';
import styles from './atendimento.module.css';

const n = (v: number) => v.toLocaleString('pt-BR');
const DESTINO = '/admin/atendimento/resultado';

/** Quem gastou, em texto (a cor da barra nunca é a única pista). Sem divisão confiável: só o total. */
export function textoDivisao({ divisao }: UsoDoMes) {
  if (!divisao) return 'Wall-e e equipe pelo painel somados.';
  return [`Wall-e ${n(divisao.walle)}`, `Equipe pelo painel ${n(divisao.equipe)}`, ...(divisao.apagadas ? [`Já apagadas do histórico ${n(divisao.apagadas)}`] : [])].join(' · ');
}
/** Quanto falta e quando acaba, no ritmo do mês. */
export function textoPrevisao(uso: UsoDoMes, agora: Date) {
  const volta = diaFalado(viradaDoMes(uso.mes));
  if (uso.estado === 'ATINGIDO') return `O Wall-e está pausado. Ele volta em ${volta}.`;
  const faltam = uso.limite - uso.usadas, p = preverMes(uso, agora);
  return `${faltam === 1 ? 'Falta 1 mensagem.' : `Faltam ${n(faltam)} mensagens.`}${!p ? '' : p.tipo === 'ACABA' ? ` No ritmo atual, acabam por volta de ${diaFalado(p.dia)}.` : ` No ritmo atual, o mês termina com cerca de ${n(p.total)}.`}`;
}

function Barra({ uso }: { uso: UsoDoMes }) {
  const base = Math.max(uso.limite, uso.usadas), largura = (v: number) => ({ width: `${v / base * 100}%` });
  const d = uso.divisao ?? { walle: uso.usadas, equipe: 0, apagadas: 0 };
  return <div className={styles.barraUso} role="img" aria-label={`${n(uso.usadas)} de ${n(uso.limite)} mensagens. ${textoDivisao(uso)}`}>
    {d.walle > 0 && <i data-parte="walle" style={largura(d.walle)} />}{d.equipe > 0 && <i data-parte="equipe" style={largura(d.equipe)} />}{d.apagadas > 0 && <i data-parte="apagadas" style={largura(d.apagadas)} />}
  </div>;
}

/** Primeiros 7 dias do mês (São Paulo): depois disso a volta já não é novidade. */
const comecoDoMes = (agora: Date) => mesDoInstante(new Date(agora.getTime() - 7 * 86_400_000)) !== mesDoInstante(agora);

/** A faixa "Mês novo" está na tela? O Atendimento desconta a altura dela. */
export const mostraVolta = (uso: UsoDoMes, voltam: number, agora: Date) => uso.estado === 'NORMAL' && voltam > 0 && comecoDoMes(agora);

/** Atendimento: faixa de aviso (80% e 100%), a volta na virada e a linha do medidor. O número é o mesmo da tela Resultado.
 *  `voltam`: conversas que pararam só pelo limite de um mês anterior e ainda esperam. */
export function MedidorUso({ uso, agora, esperando, voltam = 0, verFila }: { uso: UsoDoMes; agora: Date; esperando: number; voltam?: number; verFila: () => void }) {
  const volta = diaFalado(viradaDoMes(uso.mes)), atingido = uso.estado === 'ATINGIDO';
  return <>
    {uso.estado !== 'NORMAL' && <section className={styles.faixaUso} data-estado={uso.estado} role={atingido ? 'alert' : 'status'}>
      <strong>{atingido ? `O Wall-e está pausado até ${volta}.` : textoPrevisao(uso, agora)}</strong>
      <p>{atingido
        ? `O limite de ${n(uso.limite)} mensagens do mês acabou.${esperando ? ` ${esperando === 1 ? '1 conversa espera' : `${n(esperando)} conversas esperam`} a equipe.` : ''} Responda pelo celular, que não conta no limite. Por aqui, a Meta pode cobrar do buffet.`
        : `Ao chegar a ${n(uso.limite)}, o Wall-e para e a equipe responde pelo celular. Ele volta em ${volta}.`}</p>
      <div className={styles.acoes}>{atingido && esperando > 0 && <button type="button" className={styles.primario} onClick={verFila}>Ver quem está esperando</button>}<Link href={DESTINO}>Ver uso do mês</Link></div>
    </section>}
    {mostraVolta(uso, voltam, agora) && <section className={styles.faixaUso} data-estado="VOLTOU" role="status">
      <strong>Mês novo: o Wall-e voltou.</strong>
      <p>{voltam === 1 ? '1 conversa parou pelo limite. O Wall-e volta a ela quando a família escrever de novo.' : `${n(voltam)} conversas pararam pelo limite. O Wall-e volta a cada uma quando a família escrever de novo.`}</p>
    </section>}
    <section className={styles.medidorUso} aria-label="Mensagens do mês">
      <p><strong>{`${n(uso.usadas)} de ${n(uso.limite)} mensagens em ${nomeDoMes(uso.mes)}${atingido ? ' · limite atingido' : ''}`}</strong></p>
      <p className={styles.nota}>{textoDivisao(uso)}</p>
      <Barra uso={uso} />
    </section>
  </>;
}

const linha = (nome: string, valor: string) => <li key={nome}><span>{nome}</span><span>{valor}</span></li>;
/** Tela Resultado: uso do mês, o que conta e o que acontece no limite. */
export function UsoDoMesDetalhe({ uso, agora, children }: { uso: UsoDoMes; agora: Date; children?: ReactNode }) {
  const d = uso.divisao;
  return <>
    <section className={styles.painel} aria-labelledby="uso-do-mes">
      <h2 id="uso-do-mes">Uso do mês: {nomeDoMes(uso.mes)}</h2>
      <p className={styles.numeroUso}>{n(uso.usadas)} <small>de {n(uso.limite)} mensagens</small></p>
      <Barra uso={uso} />
      {d ? <ul className={styles.legendaUso}><li data-parte="walle">Wall-e: {n(d.walle)}</li><li data-parte="equipe">Equipe pelo painel: {n(d.equipe)}</li>{d.apagadas > 0 && <li data-parte="apagadas">Já apagadas do histórico: {n(d.apagadas)}</li>}</ul> : <p>{textoDivisao(uso)}</p>}
      <p>{textoPrevisao(uso, agora)}{uso.estado === 'NORMAL' ? ` O aviso chega em ${n(uso.aviso)}.` : ''}</p>
      {children}
    </section>
    <div className={styles.doisUso}>
      <section className={styles.painel} aria-labelledby="uso-conta"><h2 id="uso-conta">O que conta</h2><ul className={styles.linhasUso}>
        {linha('Resposta do Wall-e', 'Conta')}{linha('Resposta da equipe pelo painel', 'Conta')}{linha('Texto com PDF', 'Conta 2')}
        {linha('Resposta da equipe pelo celular', 'Não conta')}{linha('Mensagem da família', 'Não conta')}{linha('Teste do Wall-e', 'Não conta')}</ul></section>
      <section className={styles.painel} aria-labelledby="uso-acontece"><h2 id="uso-acontece">O que acontece</h2><ul className={styles.linhasUso}>
        {linha(`Em ${n(uso.aviso)}`, 'Aviso aqui e por e-mail')}{linha(`Em ${n(uso.limite)}`, 'O Wall-e pausa')}{linha('Depois disso, pelo celular', 'Não conta no limite')}
        {linha('Depois disso, pelo painel', 'A Meta pode cobrar do buffet')}{linha('Dia 1º', 'Zera e o Wall-e volta')}</ul>
        <p className={styles.nota}>O e-mail vai para quem recebe os avisos da equipe, em Configurações do atendimento.</p></section>
    </div>
  </>;
}
