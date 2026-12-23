'use client';
import { useCallback, useEffect, useState } from 'react';
import { postarPublico } from '@/components/acesso/token';
import type { HistoricoDoApp } from '@/lib/equipe-app/historico';
import a from './AppEquipe.module.css';
import { ItemHistorico, Placar, Regra, type Comando, type Estilo } from './ItemHistorico';
import { Topo } from './pecas';

const ROTA = '/equipe-app/api/historico';
const E: Estilo = { item: a.registro, entre: a.entre, forte: a.forte, nota: a.nota, selo: a.chip, bom: a.ok, alerta: a.alerta, valor: a.valorGrande, form: a.registro, campo: a.campo, acoes: a.acoes, principal: a.botao, leve: a.secundario, erro: a.erro };

/** Festas que já passaram e notas, um cartão por buffet: cada nota sai só das festas daquele buffet. `voltas` muda quando a conexão volta, e aí relê. */
export function Historico({ aoPerderAcesso, voltas = 0 }: { aoPerderAcesso: () => void; voltas?: number }) {
  const [d, setD] = useState<HistoricoDoApp | null>(null), [erro, setErro] = useState(''), [vez, setVez] = useState(0), [paginas, setPaginas] = useState(1);
  useEffect(() => {
    let vale = true;
    void fetch(`${ROTA}?paginas=${paginas}`, { cache: 'no-store' }).then(async r => {
      const j = await r.json().catch(() => null);
      if (!vale) return;
      if (r.status === 401) aoPerderAcesso(); else if (r.ok && j?.ok) { setD(j.data); setErro(''); } else setErro(j?.erro ?? 'Não foi possível abrir o histórico agora.');
    }).catch(() => { if (vale) setErro('Sem conexão. Confira sua internet e tente de novo.'); });
    return () => { vale = false; };
  }, [vez, voltas, paginas, aoPerderAcesso]);
  const enviar = useCallback(async (c: Comando) => { const r = await postarPublico<HistoricoDoApp>(`${ROTA}?paginas=${paginas}`, c); if (!r.ok) { if (r.status === 409) setVez(v => v + 1); return r.erro; } setD(r.data); return null; }, [paginas]);
  return <><Topo titulo="Seu histórico" sub="As festas que já passaram e a nota de cada lado." />
    <main className={a.corpo} aria-busy={!d && !erro}>
      {erro && <><p className={a.erro} role="alert">{erro}</p><button type="button" className={a.secundario} onClick={() => setVez(v => v + 1)}>Tentar de novo</button></>}
      {!d && !erro && <p className={a.sub}>Só um instante.</p>}
      {d?.disponivel && d.buffets.map((b, i) => <section key={i} className={a.card}><h2>{b.buffet}</h2>
        <Placar titulo="Sua nota neste buffet" n={b.nota} lado="PESSOA" e={E} /><Placar titulo="Nota do buffet" n={b.notaDoBuffet} lado="BUFFET" e={E} /><Regra e={E} />
        {b.escalas.length ? <ul className={a.registros}>{b.escalas.map(x => <ItemHistorico key={x.id} x={x} lado="PESSOA" podeAgir enviar={enviar} e={E} />)}</ul> : <p>Nenhuma festa passada com este buffet.</p>}
        {b.mais > 0 && <button type="button" className={a.secundario} onClick={() => setPaginas(p => p + 1)}>Ver festas mais antigas</button>}
      </section>)}
      {d && !d.disponivel && <p>O histórico ainda não está disponível.</p>}
      {d?.disponivel && !d.buffets.length && <p>Você ainda não tem festas passadas.</p>}
      {d?.disponivel && d.buffets.length > 0 && <p className={a.nota}>Cada buffet vê só as festas e a nota que você tem com ele. A nota não impede ninguém de receber convite.</p>}
    </main></>;
}
