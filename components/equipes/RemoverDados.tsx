'use client';

import { useEffect, useRef, useState } from 'react';
import { adminFetch } from '@/lib/http/admin-fetch';
import type { consultarRemocao } from '@/lib/equipe/remocao-dados';
import { erroHumano } from '@/lib/festas/ux';
import styles from './profissionais.module.css';

/**
 * Remoção dos dados a pedido do profissional (D-EF-8), na ficha dele. Só a Gestão vê. Antes de confirmar, a tela diz o que sai, o que
 * fica e até quando; não tem volta. Quem ainda está escalado ou usa o aplicativo recebe o que fazer antes.
 */
type Previa = Awaited<ReturnType<typeof consultarRemocao>>;
const SEM_CONEXAO = 'Não foi possível falar com o servidor. Confira a conexão e tente de novo.';
const dataBr = (d: string) => d.split('-').reverse().join('/');

export default function RemoverDados({ prestadorId, nome, aoRemover }: { prestadorId: string; nome: string; aoRemover: (aviso: string) => void }) {
  const url = `/api/admin/equipe/prestadores/${encodeURIComponent(prestadorId)}/remover-dados`;
  const [previa, setPrevia] = useState<Previa | null>(null), [ocupado, setOcupado] = useState(false), [erro, setErro] = useState('');
  const chave = useRef<{ corpo: string; id: string } | null>(null), titulo = useRef<HTMLHeadingElement | null>(null), abrir = useRef<HTMLButtonElement | null>(null), voltar = useRef(false);
  // O foco vai ao título ao abrir e volta ao botão ao desistir.
  useEffect(() => { if (previa) titulo.current?.focus(); else if (voltar.current) { voltar.current = false; abrir.current?.focus(); } }, [previa]);

  async function pedir<T>(corpo?: unknown): Promise<T | null> {
    setOcupado(true); setErro('');
    try {
      const resposta = await adminFetch(url, { cache: 'no-store', ...(corpo ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) } : {}) });
      const r = await resposta.json();
      if (r.ok) return r.data as T;
      setErro(erroHumano(r.erro ?? 'Não foi possível concluir.'));
      // A situação mudou com a prévia aberta: a tela lê de novo, para a Gestão conferir o que sai e o que fica antes de repetir.
      if (corpo && resposta.status === 409) {
        const nova = await (await adminFetch(url, { cache: 'no-store' })).json();
        if (nova.ok) setPrevia(nova.data as Previa);
      }
    } catch { setErro(SEM_CONEXAO); } finally { setOcupado(false); }
    return null;
  }
  async function conferir() { const p = await pedir<Previa>(); if (p) setPrevia(p); }
  async function remover() {
    if (!previa) return;
    const corpo = { revisao: previa.revisao, nomeFicaAte: previa.nomeFicaAte }, texto = JSON.stringify(corpo);
    // A mesma tentativa repete a mesma chave: sem conexão na volta, tentar de novo devolve o resultado já gravado.
    if (chave.current?.corpo !== texto) chave.current = { corpo: texto, id: crypto.randomUUID() };
    if (await pedir({ ...corpo, chave: chave.current.id })) aoRemover(previa.nomeFicaAte
      ? `Dados removidos. O nome fica só no registro dos pagamentos, até ${dataBr(previa.nomeFicaAte)}.` : 'Dados removidos.');
  }

  if (!previa) return <>
    <button ref={abrir} type="button" className={styles.leve} disabled={ocupado} onClick={() => void conferir()}>{ocupado ? 'Conferindo…' : 'Remover dados a pedido'}</button>
    {erro && <p className={styles.erro} role="alert">{erro}</p>}
  </>;
  const desistir = () => { voltar.current = true; setErro(''); setPrevia(null); };
  return <section className={styles.festa} aria-labelledby={`remover-${prestadorId}`}>
    <h3 id={`remover-${prestadorId}`} ref={titulo} tabIndex={-1}>Remover os dados de {nome}</h3>
    {previa.impede ? <><p>{previa.impede}</p><div className={styles.acoes}><button type="button" className={styles.leve} onClick={desistir}>Entendi</button></div></> : <>
      <p>Use quando a própria pessoa pedir. Não dá para desfazer.</p>
      <p><strong>Sai agora:</strong> {previa.nomeFicaAte ? '' : 'o nome, '}o telefone, as funções, o valor padrão e o que foi escrito sobre a pessoa. Os convites e links abertos são cancelados.</p>
      <p><strong>Fica:</strong> {previa.nomeFicaAte
        ? `o nome, as escalas e os valores combinados, para comprovar o pagamento, até ${dataBr(previa.nomeFicaAte)}.`
        : 'só o histórico das escalas e dos convites, sem o nome.'}</p>
      {erro && <p className={styles.erro} role="alert">{erro}</p>}
      <div className={styles.acoes}><button type="button" className={styles.leve} disabled={ocupado} onClick={desistir}>Cancelar</button>
        <button type="button" className={`${styles.leve} ${styles.remover}`} disabled={ocupado} onClick={() => void remover()}>{ocupado ? 'Removendo…' : 'Remover dados'}</button></div>
    </>}
  </section>;
}
