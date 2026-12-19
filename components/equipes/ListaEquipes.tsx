'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { adminFetch } from '@/lib/http/admin-fetch';
import { erroHumano } from '@/lib/festas/ux';
import base from '@/components/festas/festa.module.css';
import styles from './equipes.module.css';

/**
 * Página Equipes (M02-F1b): próximas festas da empresa e a situação da equipe de cada uma (GET /api/admin/equipe/festas).
 * Só leitura, nada de dinheiro. A linha inteira abre a festa direto na aba Equipe (/admin/festas/<id>?aba=equipe), que
 * continua sendo a tela onde a equipe é montada. A resposta fica presa aos filtros que a pediram.
 */
type Festa = {
  festaId: string; data: string | null; horaInicio: string | null; horaFim: string | null; estabelecimento: string | null; salao: string | null;
  pacote: string | null; convidados: number | null; nome: string;
  situacao: 'SEM_EQUIPE' | 'FALTAM' | 'COMPLETA'; rotulo: string; cobertura: string | null; aRever: boolean;
};
type Resposta = { periodo: { de: string; ate: string; ajustado: boolean }; limitada: boolean; festas: Festa[] };
type Lido = { chave: string; dados: Resposta | null; mensagem: string };

const diaBr = (d: string) => d.split('-').reverse().join('/');
function quando(f: Festa) {
  if (!f.data) return 'Data não informada';
  const semana = new Date(f.data + 'T12:00:00Z').toLocaleDateString('pt-BR', { weekday: 'short', timeZone: 'UTC' });
  const horario = f.horaInicio && f.horaFim ? `${f.horaInicio}–${f.horaFim}` : f.horaInicio ?? 'horário não informado';
  return `${semana} ${diaBr(f.data)} · ${horario}`;
}
const onde = (f: Festa) => [f.estabelecimento, f.salao].filter(Boolean).join(' · ') || 'Unidade não informada';
const oque = (f: Festa) => [f.pacote || 'Pacote não informado', f.convidados === null ? 'convidados não informados' : `${f.convidados} convidados`].join(' · ');

async function ler(chave: string): Promise<Omit<Lido, 'chave'>> {
  try {
    const r = await adminFetch(`/api/admin/equipe/festas${chave ? `?${chave}` : ''}`, { cache: 'no-store' });
    const corpo = await r.json().catch(() => null);
    if (!r.ok || !corpo?.ok || !Array.isArray(corpo?.data?.festas)) {
      const erro = corpo?.erro;
      return { dados: null, mensagem: typeof erro === 'string' && erro ? (r.status === 403 ? erroHumano(erro) : erro) : 'Não foi possível carregar as festas.' };
    }
    return { dados: corpo.data as Resposta, mensagem: '' };
  } catch {
    return { dados: null, mensagem: 'Não foi possível carregar as festas. Confira a conexão.' };
  }
}

export default function ListaEquipes() {
  const [de, setDe] = useState('');
  const [ate, setAte] = useState('');
  const [soIncompletas, setSoIncompletas] = useState(false);
  const [tentativa, setTentativa] = useState(0);
  const [lido, setLido] = useState<Lido | null>(null);

  const q = new URLSearchParams();
  if (de) q.set('de', de);
  if (ate) q.set('ate', ate);
  if (soIncompletas) q.set('incompletas', '1');
  const chave = q.toString();
  const pedido = `${chave}#${tentativa}`;

  useEffect(() => {
    let ativo = true;
    void ler(chave).then((r) => { if (ativo) setLido({ chave: pedido, ...r }); });
    return () => { ativo = false; };
  }, [chave, pedido]);

  const atual = lido?.chave === pedido ? lido : null;
  const dados = atual?.dados ?? null;

  return <main className={base.page} data-pagina-equipes="">
    <h1>Equipes</h1>
    <p>Próximas festas e como está a equipe de cada uma. Toque numa festa para ver ou montar a equipe.</p>
    <section className={base.card} aria-label="Filtros">
      <div className={styles.filtros}>
        <label>De
          <input type="date" value={de} onChange={(e) => setDe(e.target.value)} />
        </label>
        <label>Até
          <input type="date" value={ate} onChange={(e) => setAte(e.target.value)} />
        </label>
        <label className={styles.marcar}>
          <input type="checkbox" checked={soIncompletas} onChange={(e) => setSoIncompletas(e.target.checked)} />
          Só incompletas ou a rever
        </label>
      </div>
      {dados && <p className={styles.periodo} role="status">
        Festas de {diaBr(dados.periodo.de)} a {diaBr(dados.periodo.ate)}.
        {dados.periodo.ajustado && ' O período foi limitado a 180 dias.'}
      </p>}
    </section>
    {!atual && <p role="status">Carregando as festas…</p>}
    {atual && !dados && <div className={base.warning} role="alert">
      <p>{atual.mensagem}</p>
      <button type="button" className={styles.tentar} onClick={() => setTentativa((n) => n + 1)}>Tentar de novo</button>
    </div>}
    {dados && dados.festas.length === 0 && <p>{soIncompletas ? 'Nenhuma festa incompleta ou a rever neste período.' : 'Nenhuma festa neste período.'}</p>}
    {dados && dados.festas.length > 0 && <ul className={styles.lista} data-lista-equipes="">
      {dados.festas.map((f) => <li key={f.festaId} className={styles.item}>
        <Link className={styles.linha} href={`/admin/festas/${f.festaId}?aba=equipe`} data-situacao={f.situacao} data-a-rever={f.aRever ? '' : undefined}>
          <span>
            <span className={styles.nome}>{f.nome}</span>
            <span className={styles.detalhe}>{quando(f)}</span>
            <span className={styles.detalhe}>{onde(f)}</span>
            <span className={styles.detalhe}>{oque(f)}</span>
          </span>
          <span className={styles.situacao}>
            <span className={[styles.selo, f.situacao === 'COMPLETA' ? styles.completa : f.situacao === 'FALTAM' ? styles.alerta : ''].join(' ')}>{f.rotulo}</span>
            {f.aRever && <span className={[styles.selo, styles.alerta].join(' ')}>A rever</span>}
            {f.cobertura && <span className={styles.cobertura}>{f.cobertura}</span>}
          </span>
        </Link>
      </li>)}
    </ul>}
    {dados?.limitada && <p>Mostrando as primeiras 300 festas do período. Escolha um período menor para ver as demais.</p>}
  </main>;
}
