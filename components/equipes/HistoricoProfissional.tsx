'use client';
import { useEffect, useState } from 'react';
import { ItemHistorico, Placar, Regra, type Comando, type Estilo } from '@/components/equipe-app/ItemHistorico';
import type { HistoricoDaFicha } from '@/lib/equipe-app/historico';
import { adminFetch } from '@/lib/http/admin-fetch';
import { erroHumano } from '@/lib/festas/ux';
import base from '@/components/festas/festa.module.css';
import s from './profissionais.module.css';

const E: Estilo = { item: s.festa, entre: s.entre, nota: s.detalhe, forte: s.nome, selo: s.selo, bom: s.bom, alerta: s.ruim, valor: s.valor, form: s.form, acoes: s.acoes, principal: base.destaque, leve: s.leve, erro: s.erro };
const SEM_CONEXAO = 'Não foi possível falar com o servidor. Confira a conexão e tente de novo.';

/** Histórico de festas do profissional com este buffet, a nota dele aqui e o registro do que aconteceu (M02-F5b). */
export default function HistoricoProfissional({ prestadorId, aoMudar }: { prestadorId: string; aoMudar: () => void }) {
  const [d, setD] = useState<HistoricoDaFicha | null>(null), [erro, setErro] = useState(''), [vez, setVez] = useState(0), [todas, setTodas] = useState(false), [paginas, setPaginas] = useState(1);
  const rota = `/api/admin/equipe/prestadores/${prestadorId}/historico?paginas=${paginas}`;
  useEffect(() => {
    let vale = true;
    void adminFetch(rota, { cache: 'no-store' }).then(async r => {
      const c = await r.json().catch(() => null);
      if (!vale) return;
      if (r.ok && c?.ok) { setD(c.data); setErro(''); } else if (r.status === 404) setD({ disponivel: false }); else setErro('Não foi possível carregar o histórico.');
    }).catch(() => { if (vale) setErro(SEM_CONEXAO); });
    return () => { vale = false; };
  }, [rota, vez]);
  async function enviar(c: Comando) {
    try {
      const res = await adminFetch(rota, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(c) }), r = await res.json();
      if (!r.ok) { if (res.status === 409) setVez(v => v + 1); return erroHumano(r.erro ?? 'Não foi possível salvar.'); }
      setD(r.data); aoMudar(); return null;
    } catch { return SEM_CONEXAO; }
  }
  if (d && !d.disponivel) return null;
  return <section aria-label="Histórico de festas"><h3>Histórico e nota</h3>
    {erro && <div className={base.warning} role="alert"><p>{erro}</p><button type="button" onClick={() => setVez(v => v + 1)}>Tentar de novo</button></div>}
    {!d && !erro && <p role="status">Carregando o histórico…</p>}
    {d && <><Placar titulo="Nota com este buffet" n={d.nota} lado="PESSOA" e={E} /><Regra e={E} />
      {!d.usaOApp && d.escalas.length > 0 && <p className={s.alerta}>Esta pessoa não usa o aplicativo e não vê estes registros. Avise antes de registrar falta ou desistência.</p>}
      {d.escalas.length ? <ul className={s.lista}>{(todas ? d.escalas : d.escalas.slice(0, 5)).map(x => <ItemHistorico key={x.id} x={x} lado="BUFFET" podeAgir={d.podeOperar} enviar={enviar} e={E} />)}</ul> : <p>Nenhuma festa passada com este buffet.</p>}
      {!todas && d.escalas.length > 5 && <button type="button" className={s.leve} onClick={() => setTodas(true)}>Ver as {d.escalas.length + d.mais} festas</button>}
      {todas && d.mais > 0 && <button type="button" className={s.leve} onClick={() => setPaginas(p => p + 1)}>Ver festas mais antigas</button>}</>}
  </section>;
}
