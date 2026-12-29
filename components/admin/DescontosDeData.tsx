'use client';
import Link from 'next/link';
import { useState } from 'react';
import { EstadoCarga, enviarMarketing, useMarketing } from '@/components/admin/marketing/comum';
import type { DescontoDeData, EstadoDescontosData } from '@/lib/comercial/descontos-data-admin';
import styles from './descontos-pagamento.module.css';

const URL_API = '/api/admin/configuracoes/descontos/data';
const dataBr = (iso: string) => iso.split('-').reverse().join('/');

/** Descontos definidos na Agenda para uma data, um pacote e um horário: a lista e o botão de remover. */
export default function DescontosDeData({ numero }: { numero: number }) {
  const { dados, falha, carregando, recarregar, setDados } = useMarketing<EstadoDescontosData>(URL_API);
  const [removendo, setRemovendo] = useState<string | null>(null);
  const [aviso, setAviso] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);

  async function remover(d: DescontoDeData) {
    if (removendo) return;
    setRemovendo(d.id);
    setAviso(null);
    try {
      setDados(await enviarMarketing<EstadoDescontosData>(URL_API, { acao: 'remover', id: d.id }));
      setAviso({ tipo: 'ok', texto: `Desconto de ${dataBr(d.data)} removido. Os fechamentos já feitos não mudam.` });
    } catch (e) {
      setAviso({ tipo: 'erro', texto: e instanceof Error ? e.message : 'Não foi possível remover.' });
    } finally {
      setRemovendo(null);
    }
  }

  return <section className={styles.cartao} aria-labelledby="desc-data">
    <h2 id="desc-data">{numero}. Descontos de uma data</h2>
    <p className={styles.muted}>
      Para dar desconto em um pacote, numa data e num horário, abra a <Link className={styles.link} href="/admin/disponibilidade">Agenda</Link>, clique no dia e use “Desconto desta data”.
      Ele fica no lugar do desconto do dia da semana e das promoções, sem somar. O desconto do Pix continua valendo à parte.
    </p>
    <EstadoCarga carregando={carregando && !dados} falha={falha} aoTentar={recarregar} />
    {dados && (dados.descontos.length === 0 ? <p className={styles.muted}>Nenhuma data com desconto próprio.</p>
      : <ul className={styles.promocoes} aria-label="Descontos de uma data">{dados.descontos.map((d) => <li key={d.id}>
          <b className={styles.promocaoPct}>{d.percentual}%</b>
          <div className={styles.promocaoTexto}>
            <strong>{dataBr(d.data)} · {d.pacoteNome}</strong>
            <span>{d.horarioNome}, {d.inicio} às {d.fim}{d.titulo ? ` · “${d.titulo}”` : ''}</span>
          </div>
          <div className={styles.promocaoAcoes}>
            <button type="button" className={styles.botaoPerigo} disabled={removendo !== null} aria-label={`Remover o desconto de ${dataBr(d.data)}, ${d.pacoteNome}`} onClick={() => void remover(d)}>{removendo === d.id ? 'Removendo…' : 'Remover'}</button>
          </div>
        </li>)}</ul>)}
    <div aria-live="polite">{aviso && <p className={aviso.tipo === 'ok' ? styles.ok : styles.erro} role={aviso.tipo === 'erro' ? 'alert' : undefined}>{aviso.texto}</p>}</div>
  </section>;
}
