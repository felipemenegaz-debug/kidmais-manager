'use client';
import { useCallback, useEffect, useState } from 'react';
import { adminFetch } from '@/lib/http/admin-fetch';
import type { Regra } from '@/lib/porta/domain';
import { VoltarConfiguracoes } from '@/components/admin/VoltarConfiguracoes';
import FormularioRegra, { regraCompleta } from './FormularioRegra';
import ui from './porta.module.css';

type Dados = { regra: Regra; revisao: number; salva: boolean; podeEditar: boolean };
const API = '/api/admin/configuracoes/porta';

export default function QuemNaoPaga() {
  const [dados, setDados] = useState<Dados | null>(null), [regra, setRegra] = useState<Regra | null>(null);
  const [erro, setErro] = useState(''), [aviso, setAviso] = useState(''), [salvando, setSalvando] = useState(false);
  const pedir = useCallback(async (init: RequestInit = {}) => {
    const r = await adminFetch(API, { cache: 'no-store', ...init });
    const j = await r.json().catch(() => null) as { ok?: boolean; data?: Dados; erro?: string } | null;
    if (!r.ok || !j?.ok || !j.data) throw new Error(j?.erro ?? 'Não foi possível carregar. Tente de novo.');
    return j.data;
  }, []);
  const mostrar = (d: Dados) => { setDados(d); setRegra(d.regra); setErro(''); };
  const falhou = (e: unknown) => setErro(e instanceof Error && e.message ? e.message : 'Sem conexão. Tente de novo.');
  useEffect(() => {
    let vivo = true;
    pedir().then(d => { if (vivo) mostrar(d); }, e => { if (vivo) falhou(e); });
    return () => { vivo = false; };
  }, [pedir]);
  async function salvar() {
    if (!dados || !regra || salvando) return;
    setSalvando(true); setErro(''); setAviso('');
    try {
      mostrar(await pedir({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...regra, revisao: dados.revisao }) }));
      setAviso('Regra salva.');
    } catch (e) { falhou(e); } finally { setSalvando(false); }
  }
  const recarregar = () => { setErro(''); setAviso(''); pedir().then(mostrar, falhou); };
  return <main className={`${ui.base} ${ui.pagina}`}>
    <VoltarConfiguracoes />
    <h1>Quem não paga</h1><p className={ui.intro}>O buffet escolhe. A porta da festa segue esta regra.</p>
    {erro && <div role="alert" className={ui.aviso}><p>{erro}</p><button type="button" className={ui.mini} onClick={recarregar}>Carregar de novo</button></div>}
    {!dados && !erro && <p role="status">Carregando a regra…</p>}
    {dados && regra && <div className={ui.duas}><section className={ui.card} aria-label="Regra do buffet">
      {!dados.salva && <p className={ui.ajuda}>Esta é uma sugestão. Ela só vale depois que você salvar.</p>}
      {!dados.podeEditar && <p className={ui.ajuda}>Só a Gestão muda esta regra.</p>}
      <FormularioRegra regra={regra} aoMudar={r => { setRegra(r); setAviso(''); }} bloqueado={!dados.podeEditar || salvando} />
      {dados.podeEditar && <div className={ui.acoes}><button type="button" className={ui.principal} disabled={salvando || !regraCompleta(regra)} onClick={() => void salvar()}>{salvando ? 'Salvando…' : 'Salvar regra'}</button></div>}
      <p role="status" className={ui.bom}>{aviso}</p>
    </section><aside className={ui.card}><h2>Quando vale</h2><ul className={ui.quieto}>
      <li>Festas contratadas daqui para frente.</li><li>Festa já contratada: a Gestão confirma a regra antes da primeira chegada.</li><li>Equipe do buffet, fotógrafo e animador não são marcados na porta.</li></ul></aside></div>}
  </main>;
}
